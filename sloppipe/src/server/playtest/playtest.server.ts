import { db } from "#/db";
import { env } from "#/env";
import { readGameSettings } from "../content/docs";
import { createFeedback, OwnerError } from "../content/owner";
import { runOwner } from "../content/owner-live.server";
import { contentRoot } from "../content/root";
import { log } from "../log";
import { publicOrigin } from "../settings";
import { buildDetail } from "../studio/detail";
import { handlePlaytest } from "./handler";
import {
	claimResponse,
	EXPIRY_DAYS,
	getLink,
	insertLink,
	listLinks,
	releaseResponse,
	revokeLink,
} from "./store";
import { type LinkRecord, linkState, linkToken, playtestPrefix } from "./token";

// Area P: playtest links, live wiring (database, content root, auth secret).

export function servePlaytest(request: Request): Promise<Response> {
	const root = contentRoot();
	return handlePlaytest(request, {
		root,
		secret: env.BETTER_AUTH_SECRET,
		lookup: (id) => getLink(db, id),
		claim: (id) => claimResponse(db, id),
		release: (id) => releaseResponse(db, id),
		build: (id) => buildDetail(root, id),
		gameTitle: async (slug) =>
			(await readGameSettings(root, slug))?.settings.title ?? null,
		saveFeedback: async (input) => {
			const outcome = await runOwner((ctx) => createFeedback(ctx, input));
			return outcome.ok
				? { ok: true, id: outcome.id }
				: { ok: false, error: outcome.error };
		},
		log,
	});
}

export interface LinkView {
	id: string;
	slug: string;
	buildId: string;
	label: string;
	createdAt: string;
	expiresAt: string;
	revokedAt: string | null;
	maxResponses: number | null;
	responses: number;
	lastResponseAt: string | null;
	state: ReturnType<typeof linkState>;
	/** Path of the playtest page (the token is in it). */
	path: string;
}

function view(link: LinkRecord): LinkView {
	return {
		id: link.id,
		slug: link.slug,
		buildId: link.buildId,
		label: link.label,
		createdAt: link.createdAt.toISOString(),
		expiresAt: link.expiresAt.toISOString(),
		revokedAt: link.revokedAt?.toISOString() ?? null,
		maxResponses: link.maxResponses,
		responses: link.responses,
		lastResponseAt: link.lastResponseAt?.toISOString() ?? null,
		state: linkState(link),
		path: playtestPrefix(linkToken(env.BETTER_AUTH_SECRET, link)),
	};
}

export async function linksView(input: {
	slug: string;
	buildId?: string | undefined;
}) {
	const links = (await listLinks(db, input.slug))
		.filter((link) => !input.buildId || link.buildId === input.buildId)
		.map(view);
	return { links, publicOrigin: publicOrigin() };
}

type Result =
	| { ok: true; link: LinkView }
	| { ok: false; code: OwnerError["code"]; error: string };

export async function createLink(input: {
	slug: string;
	buildId: string;
	label: string;
	days: number;
	maxResponses?: number | null | undefined;
}): Promise<Result> {
	const root = contentRoot();
	const label = input.label.replace(/\s+/g, " ").trim();
	if (!label || Array.from(label).length > 80)
		return {
			ok: false,
			code: "invalid",
			error: "Label: one line, at most 80 characters",
		};
	if (!(EXPIRY_DAYS as readonly number[]).includes(input.days))
		return { ok: false, code: "invalid", error: "Expiry is 1, 7 or 30 days" };
	const cap = input.maxResponses ?? null;
	if (cap !== null && !(Number.isInteger(cap) && cap >= 1 && cap <= 1000))
		return { ok: false, code: "invalid", error: "Response cap is 1 to 1000" };
	if (!(await readGameSettings(root, input.slug)))
		return {
			ok: false,
			code: "not-found",
			error: `No game entry ${input.slug}`,
		};
	const detail = await buildDetail(root, input.buildId);
	if (!detail || detail.summary.gameDir !== `games/${input.slug}`)
		return {
			ok: false,
			code: "invalid",
			error: "That build does not belong to this game",
		};
	const link = await insertLink(db, {
		slug: input.slug,
		buildId: input.buildId,
		label,
		days: input.days as (typeof EXPIRY_DAYS)[number],
		maxResponses: cap,
	});
	log({ event: "playtest.link_created", link: link.id, slug: link.slug });
	return { ok: true, link: view(link) };
}

export async function revoke(input: { id: string }): Promise<Result> {
	const link = await revokeLink(db, input.id);
	if (!link) return { ok: false, code: "not-found", error: "No such link" };
	log({ event: "playtest.link_revoked", link: link.id });
	return { ok: true, link: view(link) };
}

/** The game a Studio build belongs to (its `games/<slug>` folder with a content entry), or null. */
export async function buildGame(buildId: string) {
	const root = contentRoot();
	const detail = await buildDetail(root, buildId);
	const match = detail
		? /^games\/([a-z0-9][a-z0-9-]{1,40})$/.exec(detail.summary.gameDir)
		: null;
	if (!match || !detail) return null;
	const slug = match[1] as string;
	const settings = await readGameSettings(root, slug);
	if (!settings) return null;
	return {
		slug,
		title: settings.settings.title,
		target: detail.summary.target,
		protected: settings.settings.protected === true,
	};
}

export { OwnerError };
