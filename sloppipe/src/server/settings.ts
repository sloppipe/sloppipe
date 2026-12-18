import { inArray } from "drizzle-orm";
import { z } from "zod";
import * as schema from "#/db/schema";
import { env, oidcConfigured } from "#/env";
import { hostnameOf, normaliseOrigin } from "./access/policy";
import type { Db } from "./content/index-store";

// App settings edited in the UI, stored in app_setting. Install-level values
// (database, secrets, OIDC client, public URL, the LAN origin floor) stay in env.

export const themeSchema = z.enum(["system", "light", "dark"]);
export type ThemeSetting = z.infer<typeof themeSchema>;

export interface AppSettings {
	authEnabled: boolean;
	extraLanOrigins: string[];
	theme: ThemeSetting;
	/** Shareable playtest links open without a session while login is on. */
	playtestWithoutSignIn: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
	authEnabled: false,
	extraLanOrigins: [],
	theme: "system",
	playtestWithoutSignIn: true,
};

const KEYS = {
	authEnabled: "auth.enabled",
	extraLanOrigins: "access.extraLanOrigins",
	theme: "ui.theme",
	playtestWithoutSignIn: "playtest.withoutSignIn",
} as const;

export class SettingsError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "SettingsError";
	}
}

export function publicOrigin(): string | null {
	return env.PUBLIC_BASE_URL ? normaliseOrigin(env.PUBLIC_BASE_URL) : null;
}

/** The install-level LAN origins from env. Always allowed; the UI cannot remove them. */
export function floorLanOrigins(): string[] {
	return [
		...new Set(
			env.SLOPPIPE_LAN_ORIGINS.split(",")
				.map((value) => normaliseOrigin(value))
				.filter((value): value is string => value !== null),
		),
	];
}

function ipv4(host: string): number[] | null {
	const parts = host.split(".");
	if (parts.length !== 4) return null;
	const numbers = parts.map((part) =>
		/^\d{1,3}$/.test(part) ? Number(part) : -1,
	);
	return numbers.every((n) => n >= 0 && n <= 255) ? numbers : null;
}

/** Private, loopback, link-local and Tailscale (CGNAT / MagicDNS) hosts only. */
export function isLanHostname(hostname: string): boolean {
	const host = hostname.toLowerCase();
	const v4 = ipv4(host);
	if (v4) {
		const [a = 0, b = 0] = v4;
		return (
			a === 10 ||
			a === 127 ||
			(a === 172 && b >= 16 && b <= 31) ||
			(a === 192 && b === 168) ||
			(a === 169 && b === 254) ||
			(a === 100 && b >= 64 && b <= 127)
		);
	}
	if (host.includes(":")) {
		return (
			host === "::1" ||
			/^f[cd][0-9a-f]{2}:/.test(host) ||
			host.startsWith("fe80:")
		);
	}
	if (!/^[a-z0-9.-]+$/.test(host)) return false;
	return (
		!host.includes(".") ||
		host === "localhost" ||
		host.endsWith(".local") ||
		host.endsWith(".lan") ||
		host.endsWith(".home.arpa") ||
		host.endsWith(".internal") ||
		host.endsWith(".ts.net")
	);
}

/** Validate and normalise UI-entered LAN origins. Throws SettingsError. */
export function validateLanOrigins(values: readonly string[]): string[] {
	const publicHost = publicOrigin()
		? hostnameOf(new URL(publicOrigin() as string).host)
		: null;
	const out: string[] = [];
	for (const value of values) {
		const origin = normaliseOrigin(value);
		if (!origin)
			throw new SettingsError(`Not an origin (scheme://host[:port]): ${value}`);
		const hostname = hostnameOf(new URL(origin).host);
		if (publicHost && hostname === publicHost)
			throw new SettingsError("The public hostname can never be a LAN origin");
		if (!isLanHostname(hostname))
			throw new SettingsError(`Not a LAN or Tailscale host: ${hostname}`);
		if (!out.includes(origin)) out.push(origin);
	}
	if (out.length > 32) throw new SettingsError("At most 32 extra origins");
	return out;
}

let cached: { at: number; value: AppSettings } | null = null;
const CACHE_MS = 2_000;

export function invalidateSettingsCache() {
	cached = null;
}

export async function loadSettings(db: Db): Promise<AppSettings> {
	if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
	const rows = await db
		.select()
		.from(schema.appSetting)
		.where(inArray(schema.appSetting.key, Object.values(KEYS)));
	const byKey = new Map(rows.map((row) => [row.key, row.value]));
	const auth = z.boolean().safeParse(byKey.get(KEYS.authEnabled));
	const origins = z
		.array(z.string())
		.safeParse(byKey.get(KEYS.extraLanOrigins));
	const theme = themeSchema.safeParse(byKey.get(KEYS.theme));
	const playtest = z.boolean().safeParse(byKey.get(KEYS.playtestWithoutSignIn));
	const value: AppSettings = {
		authEnabled: auth.success ? auth.data : DEFAULT_SETTINGS.authEnabled,
		extraLanOrigins: origins.success ? origins.data : [],
		theme: theme.success ? theme.data : DEFAULT_SETTINGS.theme,
		playtestWithoutSignIn: playtest.success
			? playtest.data
			: DEFAULT_SETTINGS.playtestWithoutSignIn,
	};
	cached = { at: Date.now(), value };
	return value;
}

/** LAN origins in force: the env floor plus the UI's extras. */
export function effectiveLanOrigins(settings: AppSettings): string[] {
	return [...new Set([...floorLanOrigins(), ...settings.extraLanOrigins])];
}

export interface SettingsPatch {
	authEnabled?: boolean | undefined;
	extraLanOrigins?: readonly string[] | undefined;
	theme?: ThemeSetting | undefined;
	playtestWithoutSignIn?: boolean | undefined;
}

export async function saveSettings(
	db: Db,
	patch: SettingsPatch,
): Promise<AppSettings> {
	const writes: { key: string; value: unknown }[] = [];
	if (patch.authEnabled !== undefined) {
		if (patch.authEnabled && !oidcConfigured())
			throw new SettingsError(
				"Login needs the OIDC client (install-level env) before it can be turned on",
			);
		writes.push({ key: KEYS.authEnabled, value: patch.authEnabled });
	}
	if (patch.extraLanOrigins !== undefined)
		writes.push({
			key: KEYS.extraLanOrigins,
			value: validateLanOrigins(patch.extraLanOrigins),
		});
	if (patch.theme !== undefined)
		writes.push({ key: KEYS.theme, value: themeSchema.parse(patch.theme) });
	if (patch.playtestWithoutSignIn !== undefined)
		writes.push({
			key: KEYS.playtestWithoutSignIn,
			value: z.boolean().parse(patch.playtestWithoutSignIn),
		});
	for (const write of writes) {
		await db
			.insert(schema.appSetting)
			.values({ key: write.key, value: write.value, updatedAt: new Date() })
			.onConflictDoUpdate({
				target: schema.appSetting.key,
				set: { value: write.value, updatedAt: new Date() },
			});
	}
	invalidateSettingsCache();
	return await loadSettings(db);
}
