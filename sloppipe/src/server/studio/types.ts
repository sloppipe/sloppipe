// Serializable shapes passed from the studio server code to the routes.
// Types only: safe to import from client code.

export type BuildKind = "example" | "game" | "proof" | "other";
export type RunKind =
	| "selftest"
	| "negative"
	| "variant"
	| "release"
	| "preview"
	| "other";

export interface BuildSummary {
	id: string;
	kit: string | null;
	target: string | null;
	recipe: string | null;
	title: string;
	/** Repo-relative folder of the game (may contain spaces). */
	gameDir: string;
	kind: BuildKind;
	ok: boolean | null;
	timestamp: string | null;
	rev: string | null;
	scenarios: { total: number; passed: number; skipped: number };
	/** Captures the run lists (not all are necessarily on disk). */
	captureCount: number;
	thumb: string | null;
	playable: boolean;
	runCount: number;
	hasResult: boolean;
	/**
	 * Set when the game's SlopPipe settings mark it protected (never run
	 * through the kit CLI again): `check` is the kit's protected-check script
	 * when one exists. A protected game without a result is not a failure.
	 */
	protected: { check: string | null } | null;
}

export interface ArtifactView {
	name: string;
	path: string;
	/** True for a folder (a web bundle): not downloadable, may be playable. */
	isDir: boolean;
	bytes: number | null;
	recordedBytes: number | null;
	/** True when the file on disk differs in size from what the run recorded. */
	changedSinceRun: boolean;
	sha256: string | null;
	hashSource: "recorded" | "computed" | null;
	note: string | null;
}

export interface ScenarioView {
	name: string;
	/** null: no verdict (skipped, or not recorded). */
	ok: boolean | null;
	skipped: boolean;
	detail: string | null;
	lastGoodFrame: string | null;
	captures: number;
}

export interface CaptureItem {
	path: string;
	name: string;
	gif: boolean;
}

export interface CaptureGroup {
	/** Heading: scenario name or the capture folder. */
	label: string;
	/** Set when the group matches a scenario of the run. */
	scenario: { name: string; ok: boolean | null } | null;
	items: CaptureItem[];
}

export interface RunLine {
	path: string;
	kind: RunKind;
	ok: boolean | null;
	scenarios: { total: number; passed: number; skipped: number };
	timestamp: string | null;
	target: string | null;
}

export interface BuildDetail {
	summary: BuildSummary;
	scenarios: ScenarioView[];
	captureGroups: CaptureGroup[];
	/** Captures listed by the run that are not on disk. */
	missingCaptures: number;
	artifacts: ArtifactView[];
	runs: RunLine[];
	resultPath: string | null;
	launch: string | null;
	scope: string | null;
	blockers: string[];
	tools: Record<string, string>;
	audio: string | null;
	play: { id: string; url: string } | null;
	/** How to (re)build it when it is not on disk. */
	rebuildHint: string | null;
}

export interface KitExample {
	id: string;
	title: string;
	target: string | null;
	recipe: string | null;
	ok: boolean | null;
	playable: boolean;
	thumb: string | null;
	kind: BuildKind;
}

/** Is the kit's status.json still evidence for the kit as committed (freshness.ts, `./gametime list`)? */
export interface KitEvidence {
	state: "fresh" | "dirty" | "stale" | "unknown";
	rev: string | null;
	dirty: boolean | null;
	/** Commits after the rev that changed the kit (stale only). */
	commits: number;
	/** Kit files that differ from the rev (stale only). */
	files: number;
	/** Subject of the newest such commit. */
	newest: string | null;
	detail: string;
	/** The command that records fresh evidence. */
	refresh: string;
}

export interface KitCard {
	kit: string;
	title: string;
	ok: boolean | null;
	present: boolean;
	timestamp: string | null;
	rev: string | null;
	dirty: boolean | null;
	evidence: KitEvidence;
	targets: {
		id: string;
		title: string | null;
		ok: boolean | null;
		scenarios: string | null;
	}[];
	recipes: string[];
	blockers: string[];
	limits: string[];
	thumb: string | null;
	examples: KitExample[];
}

export interface StudioIndex {
	kits: KitCard[];
	totals: { kits: number; green: number; examples: number; playable: number };
	other: { proofs: number; others: number };
}

export interface KitDetail {
	card: KitCard;
	title: string;
	defaultTarget: string | null;
	defaultRecipe: string | null;
	capabilities: string[];
	playNote: string | null;
	targets: {
		id: string;
		title: string | null;
		artifact: string | null;
		ok: boolean | null;
		scenarios: string | null;
		scope: string | null;
	}[];
	scope: string | null;
	tools: Record<string, string>;
	selftest: { name: string; ok: boolean | null; detail: string | null }[];
	starters: string[];
	readme: { path: string; body: string } | null;
	examples: BuildSummary[];
	proofRuns: BuildSummary[];
}
