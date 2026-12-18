import { createHash } from "node:crypto";

// Milestone evidence and acceptance (CONTENT.md section 5, "Evidence,
// acceptance and gates"). Pure; the CLI's `evidence_digest` and
// `acceptance_valid` are the reference and goals-cli.test.ts runs both.

export const GATES = [
	"prototype",
	"vertical-slice",
	"content-complete",
	"release-candidate",
	"release",
] as const;
export type Gate = (typeof GATES)[number];

export interface ResultEvidence {
	path: string;
	kind: "result";
	sha256: string;
	ok: boolean;
	scenarios: string;
	target?: string;
	source: string;
	recorded: string;
	by: string;
}

export type EvidenceEntry = string | ResultEvidence;

export interface Acceptance {
	by: "owner";
	at: string;
	evidence: string;
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** sha256 over one line per entry: `<path>\n`, or `<path>\t<sha256>\t<source>\n` for a recorded result. */
export function evidenceDigest(entries: unknown): string {
	const lines = (Array.isArray(entries) ? entries : []).map((entry) => {
		if (typeof entry === "string") return `${entry}\n`;
		if (entry && typeof entry === "object") {
			const e = entry as Record<string, unknown>;
			return `${text(e.path)}\t${text(e.sha256)}\t${text(e.source)}\n`;
		}
		return "";
	});
	return createHash("sha256").update(lines.join(""), "utf8").digest("hex");
}

/** The owner's mark counts while the milestone is done and its evidence is what was accepted. */
export function acceptanceValid(milestone: {
	status?: unknown;
	evidence?: unknown;
	accepted?: unknown;
}): boolean {
	const mark = milestone.accepted as Partial<Acceptance> | null | undefined;
	return (
		!!mark &&
		typeof mark === "object" &&
		mark.by === "owner" &&
		milestone.status === "done" &&
		mark.evidence === evidenceDigest(milestone.evidence)
	);
}

export function evidencePath(entry: unknown): string | null {
	if (typeof entry === "string") return entry;
	if (entry && typeof entry === "object") {
		const path = (entry as { path?: unknown }).path;
		return typeof path === "string" ? path : null;
	}
	return null;
}
