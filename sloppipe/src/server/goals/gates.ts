import { gametimeJson } from "../content/cli";
import { log } from "../log";

// Milestone evidence states and the gate track, from the reference CLI
// (`./gametime gates <slug> --json`): one implementation of the source
// fingerprint and the rules (CONTENT.md section 5). Read only.

export type EvidenceState = "none" | "passing" | "stale" | "failing";

export interface ResultView {
	path: string;
	ok: boolean;
	scenarios: string | null;
	target: string | null;
	recorded: string | null;
	by: string | null;
	sha256: string | null;
	on_disk: boolean;
	state: EvidenceState;
	detail: string;
}

export interface MilestoneGateView {
	id: string;
	title: string;
	status: string;
	gate: string | null;
	evidence: { state: EvidenceState; detail: string; results: ResultView[] };
	accepted: boolean;
	acceptance: "none" | "accepted" | "void";
	accepted_at: string | null;
	passed: boolean;
}

export interface GateView {
	gate: string;
	state: "empty" | "open" | "passed";
	milestones: string[];
	blocking: { id: string; why: string }[];
}

export interface GatesReport {
	milestones: MilestoneGateView[];
	track: GateView[];
	release_needs_gates: boolean;
	exempt: boolean;
	release_blocked: boolean;
	not_passed: string[];
}

/** The CLI's gate report, or null when it cannot be computed (invalid goals, missing CLI). */
export async function gatesReport(
	root: string,
	slug: string,
): Promise<GatesReport | null> {
	try {
		const out = await gametimeJson<GatesReport>(root, "gates", slug);
		return out.exitCode === 0 ? out.data : null;
	} catch (error) {
		log({ event: "gates.failed", slug, error: String(error).slice(0, 200) });
		return null;
	}
}
