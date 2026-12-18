import { execFile } from "node:child_process";
import { join } from "node:path";

// Read-only access to the reference implementation: `./gametime` in the
// content root (stdlib Python). When the app and the CLI disagree about
// content rules, the CLI wins (CONTENT.md). Only commands that never write
// are allowed here.

const READ_ONLY = new Set([
	"list",
	"validate",
	"plancheck",
	"context",
	"gates",
]);
const SLUG = /^[a-z0-9][a-z0-9-]{1,40}$/;

export class CliError extends Error {
	constructor(
		message: string,
		readonly exitCode: number | null,
		readonly stdout: string,
	) {
		super(message);
		this.name = "CliError";
	}
}

function runGametime(
	root: string,
	args: string[],
): Promise<{ code: number | null; stdout: string; stderr: string }> {
	return new Promise((resolve) => {
		execFile(
			"python3",
			[join(root, "gametime"), ...args],
			{
				cwd: root,
				encoding: "utf8",
				timeout: 30_000,
				maxBuffer: 32 * 1024 * 1024,
				env: {
					PATH: process.env.PATH ?? "/usr/bin:/bin",
					HOME: process.env.HOME ?? "/tmp",
					LANG: "C.UTF-8",
					PYTHONDONTWRITEBYTECODE: "1",
					GIT_OPTIONAL_LOCKS: "0",
					GAMETIME_AUTHOR: "owner",
					// Where the CLI keeps its hash cache when the checkout is mounted read-only.
					...(process.env.GAMETIME_STATE_DIR
						? { GAMETIME_STATE_DIR: process.env.GAMETIME_STATE_DIR }
						: {}),
				},
			},
			(error, stdout, stderr) =>
				resolve({
					code: error
						? typeof error.code === "number"
							? error.code
							: null
						: 0,
					stdout: String(stdout),
					stderr: String(stderr),
				}),
		);
	});
}

function checkArgs(command: string, slug: string | undefined) {
	if (!READ_ONLY.has(command))
		throw new CliError(`not allowed: ${command}`, null, "");
	if ((command === "context" || command === "gates") && !slug)
		throw new CliError(`${command} needs a slug`, null, "");
	if (slug !== undefined && !SLUG.test(slug))
		throw new CliError("invalid slug", null, "");
}

/**
 * Run `./gametime <command> [slug] --json` and parse its JSON. Exit code 1
 * ("check failed") still returns the parsed report; other failures throw.
 */
export async function gametimeJson<T = unknown>(
	root: string,
	command: "list" | "validate" | "plancheck" | "context" | "gates",
	slug?: string,
): Promise<{ exitCode: number; data: T }> {
	checkArgs(command, slug);
	const out = await runGametime(root, [
		command,
		...(slug ? [slug] : []),
		"--json",
	]);
	if (out.code !== 0 && out.code !== 1)
		throw new CliError(`gametime ${command} failed`, out.code, out.stdout);
	try {
		return { exitCode: out.code, data: JSON.parse(out.stdout) as T };
	} catch {
		throw new CliError(
			`gametime ${command}: no JSON on stdout`,
			out.code,
			out.stdout,
		);
	}
}

/**
 * `./gametime context <slug>` as the text an agent reads (read-only; the
 * same argument rules as gametimeJson). A non-zero exit throws with the CLI's
 * message.
 */
export async function gametimeText(
	root: string,
	command: "context",
	slug: string,
): Promise<string> {
	if (command !== "context")
		throw new CliError(`no text mode for ${command}`, null, "");
	checkArgs(command, slug);
	const out = await runGametime(root, [command, slug]);
	if (out.code !== 0)
		throw new CliError(
			(out.stderr.trim() || `gametime ${command} failed`).slice(0, 500),
			out.code,
			out.stdout,
		);
	return out.stdout;
}
