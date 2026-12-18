import { env } from "#/env";
import { commitIssues, readCommitStatus } from "./status";

/** The host committer's last status plus the issues the shell banner shows. */
export async function commitServiceStatus() {
	const view = await readCommitStatus(env.COMMIT_REQUEST_DIR);
	return { view, issues: commitIssues(view) };
}
