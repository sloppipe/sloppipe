import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { bySlug, docId, mode, sha256, slug } from "#/lib/schemas";

// Area D: per-game settings (agent mode, locks, title, summary), plan check
// with accept/revert, the owner-version diff and the agent's context pack.
const server = () => import("#/server/game-settings/game-settings.server");

export const getGameSettings = createServerFn({ method: "GET" })
	.validator((value: unknown) => bySlug.parse(value))
	.handler(async ({ data }) => (await server()).gameSettingsView(data.slug));

export const getPlanCheck = createServerFn({ method: "GET" })
	.validator((value: unknown) => bySlug.parse(value))
	.handler(async ({ data }) => (await server()).planCheck(data.slug));

export const getContextPack = createServerFn({ method: "GET" })
	.validator((value: unknown) => bySlug.parse(value))
	.handler(async ({ data }) => (await server()).contextView(data.slug));

export const getOwnerVersionDiff = createServerFn({ method: "GET" })
	.validator((value: unknown) =>
		z
			.object({ slug, docId: z.union([docId, z.literal("settings")]) })
			.parse(value),
	)
	.handler(async ({ data }) =>
		(await server()).diffView(data.slug, data.docId),
	);

const kitRef = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/, "Invalid id");
/** A start request as the owner picks it (CONTENT.md section 5, "Start request"). */
export const startInput = z.object({
	kit: kitRef,
	target: kitRef.nullable(),
	recipe: kitRef.nullable(),
});

const patch = z.object({
	title: z.string().max(120).optional(),
	summary: z.string().max(300).nullable().optional(),
	mode: mode.optional(),
	locks: z.array(docId).max(200).optional(),
	releaseNeedsGates: z.boolean().optional(),
	start: startInput.nullable().optional(),
});

/** What a settings save would record as the owner's version (shown before confirming). */
export const previewGameSettings = createServerFn({ method: "POST" })
	.validator((value: unknown) => z.object({ slug, patch }).parse(value))
	.handler(async ({ data }) => (await server()).preview(data.slug, data.patch));

export const saveGameSettings = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				slug,
				expectedSha256: z.string().optional(),
				/** The preview token the owner reviewed; required when unseen documents get recorded. */
				confirm: sha256.optional(),
				patch,
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).saveSettingsDoc(data));

/** No owner baseline yet: every document as it is now, for review before recording it. */
export const previewFirstSave = createServerFn({ method: "POST" })
	.validator((value: unknown) => bySlug.parse(value))
	.handler(async ({ data }) => (await server()).previewFirst(data.slug));

/** Record every document reviewed in `previewFirstSave` as the owner's version (`owner save`). */
export const recordFirstSave = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z.object({ slug, confirm: sha256 }).parse(value),
	)
	.handler(async ({ data }) => (await server()).recordFirst(data));

const docAction = z.object({
	slug,
	docId: z.union([docId, z.literal("settings")]),
	expectedSha256: sha256.nullable(),
});

/** Record a document's current content as the owner's version (`owner save --doc`). */
export const acceptCurrentVersion = createServerFn({ method: "POST" })
	.validator((value: unknown) => docAction.parse(value))
	.handler(async ({ data }) => (await server()).acceptCurrent(data));

/** Put a document back to the owner's version found in git history. */
export const revertToOwnerVersion = createServerFn({ method: "POST" })
	.validator((value: unknown) => docAction.parse(value))
	.handler(async ({ data }) => (await server()).revertToBaseline(data));
