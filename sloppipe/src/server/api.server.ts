import { readFile } from "node:fs/promises";
import { db } from "#/db";
import { oidcConfigured } from "#/env";
import { MAX_TEXT_BYTES } from "./content/allowlist";
import { gametimeJson } from "./content/cli";
import { parseFrontMatter } from "./content/frontmatter";
import { indexStatus, rebuildIndex } from "./content/index-store";
import { ContentPathError, resolveForRead } from "./content/paths";
import { contentRoot, contentRootStatus } from "./content/root";
import { log } from "./log";
import {
	effectiveLanOrigins,
	floorLanOrigins,
	loadSettings,
	publicOrigin,
	SettingsError,
	type SettingsPatch,
	saveSettings,
} from "./settings";
import { viewer } from "./viewer.server";

export type Json =
	| string
	| number
	| boolean
	| null
	| Json[]
	| { [key: string]: Json };

/** Front matter as plain JSON (dates become strings) so it can cross the wire. */
function jsonSafe(value: Record<string, unknown>): Record<string, Json> {
	return JSON.parse(JSON.stringify(value)) as Record<string, Json>;
}

// Server-side implementations behind the server functions in src/functions.
// Loaded lazily from there so nothing here reaches the client bundle.

export async function shellInfo() {
	const settings = await loadSettings(db);
	const who = await viewer();
	return {
		authEnabled: settings.authEnabled,
		oidcConfigured: oidcConfigured(),
		theme: settings.theme,
		user: who.user,
	};
}

export async function settingsView() {
	const settings = await loadSettings(db);
	const [root, index, validation] = await Promise.all([
		contentRootStatus(),
		indexStatus(db),
		gametimeJson<{ ok: boolean; errors: unknown[]; warnings: unknown[] }>(
			contentRoot(),
			"validate",
		)
			.then(({ data }) => ({
				ok: data.ok,
				errors: data.errors.length,
				warnings: data.warnings.length,
				error: null as string | null,
			}))
			.catch((error: unknown) => ({
				ok: null as boolean | null,
				errors: 0,
				warnings: 0,
				error: error instanceof Error ? error.message : "validate failed",
			})),
	]);
	return {
		settings,
		floorLanOrigins: floorLanOrigins(),
		effectiveLanOrigins: effectiveLanOrigins(settings),
		publicOrigin: publicOrigin(),
		oidcConfigured: oidcConfigured(),
		root,
		validation,
		index: {
			entries: index.entries,
			running: index.running,
			lastRun: index.lastRun
				? {
						id: index.lastRun.id,
						status: index.lastRun.status,
						files: index.lastRun.files,
						skipped: index.lastRun.skipped,
						error: index.lastRun.error,
						startedAt: index.lastRun.startedAt.toISOString(),
						finishedAt: index.lastRun.finishedAt?.toISOString() ?? null,
					}
				: null,
		},
	};
}

export async function updateSettings(patch: SettingsPatch) {
	try {
		const saved = await saveSettings(db, patch);
		log({ event: "settings.saved", keys: Object.keys(patch) });
		return { ok: true as const, settings: saved };
	} catch (error) {
		if (error instanceof SettingsError)
			return { ok: false as const, error: error.message };
		throw error;
	}
}

export async function startIndexRebuild() {
	const job = rebuildIndex(db, contentRoot());
	job
		.then((result) => log({ event: "index.rebuilt", ...result }))
		.catch((error: unknown) =>
			log({ event: "index.failed", error: String(error).slice(0, 300) }),
		);
	// Small indexes finish within the request; big ones keep running.
	await Promise.race([
		job.catch(() => null),
		new Promise((r) => setTimeout(r, 1500)),
	]);
	return (await settingsView()).index;
}

export async function pageView(path: string) {
	try {
		const target = await resolveForRead(contentRoot(), path);
		const bytes = await readFile(target.abs);
		if (bytes.byteLength > MAX_TEXT_BYTES)
			return { ok: false as const, error: "File is too large to show" };
		const text = bytes.toString("utf8");
		const markdown = /\.(md|markdown)$/i.test(target.rel);
		const parsed: { data: Record<string, unknown>; body: string } = markdown
			? parseFrontMatter(text)
			: { data: {}, body: text };
		return {
			ok: true as const,
			path: target.rel,
			markdown,
			frontMatter: jsonSafe(parsed.data),
			body: parsed.body,
		};
	} catch (error) {
		if (error instanceof ContentPathError)
			return { ok: false as const, error: error.message };
		throw error;
	}
}
