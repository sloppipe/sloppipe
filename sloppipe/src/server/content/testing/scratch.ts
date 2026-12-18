import { execFile } from "node:child_process";
import { cp, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { ValidationReport } from "../changeset";
import type { OwnerContext } from "../owner";

// Test helper: a throwaway repo with a copy of ./gametime and the content
// templates, under the repo's ignored .cache/scratch/. Never the real content/.

export const REPO = fileURLToPath(new URL("../../../../../", import.meta.url));
const SCRATCH = join(REPO, ".cache/scratch/sloppipe-tests");

export async function makeScratch(name: string): Promise<string> {
	const root = join(
		SCRATCH,
		`${name}-${process.pid}-${Math.random().toString(16).slice(2, 8)}`,
	);
	await mkdir(join(root, "content"), { recursive: true });
	await mkdir(join(root, "games"), { recursive: true });
	await mkdir(join(root, "platforms"), { recursive: true });
	await cp(join(REPO, "gametime"), join(root, "gametime"));
	await cp(join(REPO, "content/templates"), join(root, "content/templates"), {
		recursive: true,
	});
	await cp(join(REPO, "content/README.md"), join(root, "content/README.md"));
	return root;
}

export async function cloneScratch(
	root: string,
	name: string,
): Promise<string> {
	const copy = `${root}-${name}`;
	await cp(root, copy, { recursive: true });
	return copy;
}

export async function removeScratch(...roots: string[]) {
	for (const root of roots)
		if (root.startsWith(SCRATCH))
			await rm(root, { recursive: true, force: true });
}

export function run(
	command: string,
	args: string[],
	cwd: string,
	input?: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
	return new Promise((resolve) => {
		const child = execFile(
			command,
			args,
			{
				cwd,
				encoding: "utf8",
				env: {
					PATH: process.env.PATH ?? "/usr/bin:/bin",
					HOME: process.env.HOME ?? "/tmp",
					LANG: "C.UTF-8",
					GAMETIME_AUTHOR: "owner",
					// The reference CLI's owner tooling (`owner save|decide`) runs only with this set.
					GAMETIME_OWNER_TOOLING: "1",
					GIT_CONFIG_NOSYSTEM: "1",
				},
			},
			(error, stdout, stderr) =>
				resolve({
					code: error ? (typeof error.code === "number" ? error.code : 1) : 0,
					stdout,
					stderr,
				}),
		);
		if (input !== undefined) child.stdin?.end(input);
	});
}

/** Run the scratch repo's own ./gametime. */
export function cli(root: string, ...args: string[]) {
	return run("python3", [join(root, "gametime"), ...args], root);
}

export async function cliOk(root: string, ...args: string[]) {
	const result = await cli(root, ...args);
	if (result.code !== 0)
		throw new Error(
			`gametime ${args.join(" ")} failed: ${result.stderr || result.stdout}`,
		);
	return result.stdout;
}

export async function cliValidate(root: string): Promise<ValidationReport> {
	const result = await cli(root, "validate", "--json");
	return JSON.parse(result.stdout) as ValidationReport;
}

export function testContext(
	root: string,
	writes: { paths: string[]; subject: string }[] = [],
): OwnerContext {
	return {
		root,
		validate: cliValidate,
		afterWrite: async (paths, subject, options) => {
			// Only writes that ask for a commit; a deferred write is reindexed only.
			if (options?.commit !== false) writes.push({ paths, subject });
		},
	};
}

/** Every file under content/ as text, with timestamps normalised so two runs compare equal. */
export async function contentSnapshot(
	root: string,
): Promise<Record<string, string>> {
	const out: Record<string, string> = {};
	const walk = async (dir: string) => {
		for (const entry of await readdir(dir, { withFileTypes: true })) {
			const abs = join(dir, entry.name);
			if (entry.isDirectory()) await walk(abs);
			else {
				const rel = relative(root, abs).split(sep).join("/");
				let text = await readFile(abs, "utf8");
				if (rel.endsWith("/baseline.json"))
					text = text.replace(/"saved": "[^"]+"/, '"saved": "<t>"');
				if (rel.endsWith("/decisions.jsonl"))
					text = text.replace(/"at": "[^"]+"/g, '"at": "<t>"');
				if (rel.startsWith("content/inbox/"))
					text = text.replace(/^created: "[^"]+"$/m, 'created: "<t>"');
				out[rel] = text;
			}
		}
	};
	await walk(join(root, "content"));
	return out;
}
