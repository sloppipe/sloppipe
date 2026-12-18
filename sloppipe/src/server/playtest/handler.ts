import { fileDelivery } from "@formless63/file-delivery";
import { contentTypeFor } from "../content/mime";
import type { FeedbackInput } from "../content/owner";
import { ContentPathError } from "../content/paths";
import { playBuildDir } from "../studio/discover";
import { resolveStudioFile } from "../studio/paths";
import { playHeaders, requestOrigin, resolvePlayFile } from "../studio/play";
import { fileResponse } from "../studio/serve";
import type { BuildDetail } from "../studio/types";
import { clientKey, RateLimiter } from "./limits";
import { renderPlaytestNotice, renderPlaytestPage } from "./page";
import {
	type LinkRecord,
	linkState,
	parsePlaytestPath,
	playtestPrefix,
	playtestRequestAllowed,
	tokenLinkId,
	tokenMatches,
} from "./token";

// Request handling for /api/playtest/** (see token.ts for the URL shapes).
// The access gate already let the request through (policy.ts invariant 5);
// this handler checks the token against the link record again, binds it to
// the record's game and build, and serves nothing else.

/** Hard caps for one feedback POST (CONTENT.md section 9b). */
export const PLAYTEST_LIMITS = {
	bodyBytes: 32 * 1024,
	name: 80,
	text: 4000,
} as const;

export interface PlaytestDeps {
	root: string;
	secret: string;
	lookup: (id: string) => Promise<LinkRecord | null>;
	claim: (id: string) => Promise<LinkRecord | null>;
	release: (id: string) => Promise<void>;
	build: (id: string) => Promise<BuildDetail | null>;
	/** The entry's title, or null when content/games/<slug> does not exist. */
	gameTitle: (slug: string) => Promise<string | null>;
	saveFeedback: (
		input: FeedbackInput,
	) => Promise<{ ok: true; id: string } | { ok: false; error: string }>;
	limits?: { perLink: RateLimiter; perClient: RateLimiter };
	now?: () => number;
	log?: (event: Record<string, unknown>) => void;
}

const defaultLimits = {
	perLink: new RateLimiter(30, 10 * 60_000),
	perClient: new RateLimiter(6, 10 * 60_000),
};

const COMMON = {
	"cache-control": "no-store",
	"x-content-type-options": "nosniff",
	// same-origin, not no-referrer: a form POST under no-referrer carries
	// `Origin: null`, which the access gate refuses. The token never leaves
	// for another origin either way (the build frame is an opaque origin).
	"referrer-policy": "same-origin",
	"x-robots-tag": "noindex, nofollow",
};

const PAGE_CSP = [
	"default-src 'none'",
	"style-src 'unsafe-inline'",
	"img-src data:",
	"frame-src 'self'",
	"form-action 'self'",
	"base-uri 'none'",
	"frame-ancestors 'none'",
].join("; ");

function text(
	status: number,
	body: string,
	extra: Record<string, string> = {},
) {
	return new Response(body, {
		status,
		headers: {
			"content-type": "text/plain; charset=utf-8",
			...COMMON,
			...extra,
		},
	});
}

function html(request: Request, status: number, body: string) {
	return new Response(request.method === "HEAD" ? null : body, {
		status,
		headers: {
			"content-type": "text/html; charset=utf-8",
			"content-security-policy": PAGE_CSP,
			...COMMON,
		},
	});
}

function notice(
	request: Request,
	status: number,
	title: string,
	detail: string,
) {
	return html(request, status, renderPlaytestNotice(title, detail));
}

const formatDay = (date: Date) =>
	date.toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
		year: "numeric",
		hour: "numeric",
		minute: "2-digit",
		timeZone: "America/New_York",
		timeZoneName: "short",
	});

async function readLimited(
	request: Request,
	max: number,
): Promise<string | null> {
	const declared = Number(request.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > max) return null;
	if (!request.body) return "";
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let seen = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		seen += value.byteLength;
		if (seen > max) {
			await reader.cancel().catch(() => {});
			return null;
		}
		chunks.push(value);
	}
	return Buffer.concat(chunks).toString("utf8");
}

function downloadsOf(detail: BuildDetail) {
	return detail.artifacts
		.filter((a) => !a.isDir && a.bytes !== null)
		.slice(0, 50)
		.map((a, n) => ({
			n,
			name: a.name,
			path: a.path,
			bytes: a.bytes,
			sha256: a.sha256,
		}));
}

export async function handlePlaytest(
	request: Request,
	deps: PlaytestDeps,
): Promise<Response> {
	const now = deps.now?.() ?? Date.now();
	const url = new URL(request.url);
	const parsed = parsePlaytestPath(url.pathname);
	if (!parsed) return text(404, "Not found\n");
	const prefix = playtestPrefix(parsed.token);
	if (!parsed.slash)
		return new Response(null, {
			status: 308,
			headers: { location: prefix, ...COMMON },
		});
	if (!playtestRequestAllowed(request.method, parsed.rest))
		return parsed.rest === "feedback" || parsed.rest === ""
			? text(405, "Method not allowed\n", {
					allow: parsed.rest === "feedback" ? "POST" : "GET, HEAD",
				})
			: text(404, "Not found\n");
	const id = tokenLinkId(parsed.token);
	const link = id ? await deps.lookup(id) : null;
	if (!link || !tokenMatches(deps.secret, parsed.token, link))
		return notice(
			request,
			404,
			"Link not found",
			"Check the link you were sent.",
		);
	const state = linkState(link, now);
	if (state === "revoked" || state === "expired")
		return notice(
			request,
			410,
			"This playtest is closed",
			state === "revoked"
				? "The link was turned off."
				: "The link has expired.",
		);
	const [detail, title] = await Promise.all([
		deps.build(link.buildId),
		deps.gameTitle(link.slug),
	]);
	// The token is bound to one build of one game: the build must still be
	// that game's (games/<slug>) and the game must still have its entry.
	if (
		!detail ||
		title === null ||
		detail.summary.gameDir !== `games/${link.slug}`
	)
		return notice(
			request,
			404,
			"Build not available",
			"This build is no longer on disk.",
		);

	if (parsed.rest.startsWith("play/")) {
		if (!detail.play) return text(404, "Not found\n");
		const buildRel = await playBuildDir(deps.root, detail.play.id);
		if (!buildRel) return text(404, "Not found\n");
		try {
			const file = await resolvePlayFile(
				deps.root,
				buildRel,
				parsed.rest.slice(5),
			);
			return fileResponse(request, file.abs, file.bytes, {
				...playHeaders({
					id: detail.play.id,
					origin: requestOrigin(request.headers, request.url),
					contentType: file.contentType,
					bytes: file.bytes,
					scope: `${prefix}play/`,
				}),
				"referrer-policy": "no-referrer",
				"x-robots-tag": "noindex, nofollow",
			});
		} catch (error) {
			if (error instanceof ContentPathError)
				return text(error.code === "not-found" ? 404 : 403, "Not found\n");
			throw error;
		}
	}

	if (parsed.rest.startsWith("download/")) {
		const n = Number(parsed.rest.slice(9));
		const item = downloadsOf(detail).find((d) => d.n === n);
		if (!item) return text(404, "Not found\n");
		try {
			const target = await resolveStudioFile(deps.root, item.path);
			const delivery = fileDelivery({
				contentType: contentTypeFor(target.rel),
				filename: item.name,
				download: true,
			});
			return fileResponse(request, target.abs, item.bytes ?? 0, {
				...delivery.headers,
				...COMMON,
				"accept-ranges": "bytes",
			});
		} catch (error) {
			if (error instanceof ContentPathError) return text(404, "Not found\n");
			throw error;
		}
	}

	const page = (
		status: number,
		extra: { sent?: boolean; error?: string | null } = {},
	) =>
		html(
			request,
			status,
			renderPlaytestPage({
				prefix,
				gameTitle: title,
				label: link.label,
				build: {
					title: detail.summary.title,
					kit: detail.summary.kit,
					target: detail.summary.target,
				},
				play: detail.play !== null,
				downloads: downloadsOf(detail).map(({ path: _path, ...d }) => d),
				state: linkState(link, now) === "full" ? "full" : "active",
				sent: extra.sent ?? false,
				error: extra.error ?? null,
				expires: formatDay(link.expiresAt),
				limits: { name: PLAYTEST_LIMITS.name, text: PLAYTEST_LIMITS.text },
			}),
		);

	if (parsed.rest === "")
		return page(200, { sent: url.searchParams.get("sent") === "1" });

	// POST feedback: text fields only, hard caps, rate limits, one response slot.
	if (!request.headers.get("origin")) return text(403, "Refused: no Origin\n");
	const type = (request.headers.get("content-type") ?? "").toLowerCase();
	if (!type.startsWith("application/x-www-form-urlencoded"))
		return text(415, "Send a plain form (no files)\n");
	const limits = deps.limits ?? defaultLimits;
	if (
		!limits.perClient.take(
			`client:${link.id}:${clientKey(request.headers)}`,
			now,
		) ||
		!limits.perLink.take(`link:${link.id}`, now)
	)
		return page(429, {
			error: "Too many responses right now. Try again in a few minutes.",
		});
	const body = await readLimited(request, PLAYTEST_LIMITS.bodyBytes);
	if (body === null) return page(413, { error: "That was too long." });
	const form = new URLSearchParams(body);
	const feedback = (form.get("text") ?? "").replace(/\r\n?/g, "\n").trim();
	const who = (form.get("who") ?? "").replace(/\s+/g, " ").trim();
	const ratingRaw = form.get("rating");
	const rating =
		ratingRaw === null || ratingRaw === "" ? null : Number(ratingRaw);
	if (!feedback) return page(400, { error: "Write something first." });
	if (Array.from(feedback).length > PLAYTEST_LIMITS.text)
		return page(413, {
			error: `Feedback is at most ${PLAYTEST_LIMITS.text} characters.`,
		});
	if (Array.from(who).length > PLAYTEST_LIMITS.name)
		return page(400, {
			error: `Names are at most ${PLAYTEST_LIMITS.name} characters.`,
		});
	if (
		rating !== null &&
		!(Number.isInteger(rating) && rating >= 1 && rating <= 5)
	)
		return page(400, { error: "Rating is 1 to 5." });
	const claimed = await deps.claim(link.id);
	if (!claimed)
		return page(409, { error: "This playtest is not taking more responses." });
	const saved = await deps
		.saveFeedback({
			slug: link.slug,
			text: feedback,
			who: who || "anonymous",
			source: "link",
			rating,
			build: link.buildId,
			target: detail.summary.target,
			link: link.label,
		})
		.catch((error: unknown) => ({ ok: false as const, error: String(error) }));
	if (!saved.ok) {
		await deps.release(link.id).catch(() => {});
		deps.log?.({
			event: "playtest.feedback_failed",
			link: link.id,
			error: saved.error.slice(0, 200),
		});
		return page(500, {
			error: "Could not save your feedback. Try again later.",
		});
	}
	deps.log?.({ event: "playtest.feedback", link: link.id, feedback: saved.id });
	return new Response(null, {
		status: 303,
		headers: { location: `${prefix}?sent=1`, ...COMMON },
	});
}
