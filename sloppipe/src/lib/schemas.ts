import { z } from "zod";

// Input schemas shared by the server functions in src/functions (CONTENT.md
// section 2 id rules). The owner actions check everything again.

export const slug = z
	.string()
	.regex(/^[a-z0-9][a-z0-9-]{1,40}$/, "Invalid game slug");
export const pageId = z
	.string()
	.regex(/^[a-z0-9][a-z0-9-]{0,40}$/, "Invalid page id");
export const docId = pageId;
export const ideaId = z
	.string()
	.regex(/^\d{8}-[a-z0-9][a-z0-9-]{0,40}$/, "Invalid idea id");
export const proposalId = z
	.string()
	.regex(/^\d{8}-\d{6}-[a-z0-9][a-z0-9-]{0,60}$/, "Invalid proposal id");
export const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
export const rev = z.string().regex(/^[0-9a-f]{7,64}$/, "Invalid revision");
export const mode = z.enum(["open", "guided", "strict"]);
export const repoPath = z.string().min(1).max(1024);
export const tags = z.array(z.string().min(1).max(80)).max(64);
export const links = z.array(z.url().max(2000)).max(64);
/** Large enough for any design page; the server caps text files at 2 MiB. */
export const text = z.string().max(2 * 1024 * 1024);

export const bySlug = z.object({ slug });
