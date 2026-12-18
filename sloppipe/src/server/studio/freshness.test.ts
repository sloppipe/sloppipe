import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REPO } from "../content/testing/scratch";
import { kitEvidence, kitsEvidence } from "./freshness";

// The Studio's evidence freshness against the cases `./gametime list` is
// tested with (tests/cli/fixtures/kit-evidence.json): one rule, two
// implementations.

interface Fixture {
	kits: string[];
	steps: {
		subject: string;
		mark?: string;
		write: Record<string, string | Record<string, unknown>>;
	}[];
	expect: Record<string, Record<string, unknown>>;
	nogit: Record<string, Record<string, unknown>>;
}

const env = {
	PATH: process.env.PATH ?? "/usr/bin:/bin",
	HOME: process.env.HOME ?? "/tmp",
	GIT_CONFIG_GLOBAL: "/dev/null",
	GIT_CONFIG_NOSYSTEM: "1",
	GIT_AUTHOR_NAME: "t",
	GIT_AUTHOR_EMAIL: "t@example.invalid",
	GIT_COMMITTER_NAME: "t",
	GIT_COMMITTER_EMAIL: "t@example.invalid",
};

function resolve(value: unknown, marks: Map<string, string>): unknown {
	if (Array.isArray(value)) return value.map((v) => resolve(v, marks));
	if (value && typeof value === "object")
		return Object.fromEntries(
			Object.entries(value).map(([k, v]) => [k, resolve(v, marks)]),
		);
	if (typeof value === "string" && value.startsWith("@")) {
		const [name, n] = value.slice(1).split(":");
		const full = marks.get(name ?? "") ?? "";
		return n ? full.slice(0, Number(n)) : full;
	}
	return value;
}

let fx: Fixture;
let root: string;
const git = (...args: string[]) =>
	execFileSync("git", args, { cwd: root, env, encoding: "utf8" });

async function statusOf(kit: string) {
	try {
		return JSON.parse(
			await readFile(join(root, "platforms", kit, "status.json"), "utf8"),
		) as Record<string, unknown>;
	} catch {
		return null;
	}
}

beforeAll(async () => {
	fx = JSON.parse(
		await readFile(join(REPO, "tests/cli/fixtures/kit-evidence.json"), "utf8"),
	) as Fixture;
	root = await mkdtemp(join(tmpdir(), "sloppipe-evidence-"));
	git("init", "-q", "-b", "main");
	const marks = new Map<string, string>();
	for (const step of fx.steps) {
		for (const [rel, data] of Object.entries(step.write)) {
			await mkdir(dirname(join(root, rel)), { recursive: true });
			await writeFile(
				join(root, rel),
				typeof data === "string"
					? data
					: `${JSON.stringify(resolve(data, marks), null, 2)}\n`,
			);
		}
		git("add", "-A");
		git("commit", "-q", "-m", step.subject);
		if (step.mark) marks.set(step.mark, git("rev-parse", "HEAD").trim());
	}
});

afterAll(async () => {
	if (root?.includes("sloppipe-evidence-"))
		await rm(root, { recursive: true, force: true });
});

describe("kit evidence freshness (shared fixture with ./gametime list)", () => {
	it("each state, one kit at a time", async () => {
		for (const [kit, want] of Object.entries(fx.expect)) {
			const evidence = await kitEvidence(root, kit, await statusOf(kit));
			expect(evidence, kit).toMatchObject(want);
			expect(evidence.refresh).toBe(`./gametime selftest --kit ${kit}`);
			expect(evidence.detail).not.toBe("");
		}
	});

	it("the batch used by the Studio agrees and is cached per HEAD", async () => {
		const input = await Promise.all(
			fx.kits.map(async (kit) => ({ kit, status: await statusOf(kit) })),
		);
		const first = await kitsEvidence(root, input);
		for (const [kit, want] of Object.entries(fx.expect))
			expect(first.get(kit), kit).toMatchObject(want);
		const again = await kitsEvidence(root, input);
		expect(again.get("stale")).toBe(first.get("stale"));
		expect(first.get("stale")?.detail).toContain(
			"2 files changed in 2 commits",
		);
	});

	it("without git every kit is unknown and nothing throws", async () => {
		const copy = await mkdtemp(join(tmpdir(), "sloppipe-evidence-nogit-"));
		try {
			for (const kit of Object.keys(fx.nogit)) {
				const status = await statusOf(kit);
				if (status) {
					await mkdir(join(copy, "platforms", kit), { recursive: true });
					await writeFile(
						join(copy, "platforms", kit, "status.json"),
						JSON.stringify(status),
					);
				}
				expect(await kitEvidence(copy, kit, status), kit).toMatchObject(
					fx.nogit[kit] as Record<string, unknown>,
				);
			}
		} finally {
			await rm(copy, { recursive: true, force: true });
		}
	});
});
