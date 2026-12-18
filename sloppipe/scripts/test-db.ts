// Run the database tests against a throwaway Postgres: `docker run --rm` on a
// loopback port, stopped by container id afterwards. Never a real stack.
import { spawnSync } from "node:child_process";

const port = process.env.TEST_DB_PORT ?? "55499";
const run = spawnSync(
	"docker",
	[
		"run",
		"--rm",
		"-d",
		"-e",
		"POSTGRES_USER=t",
		"-e",
		"POSTGRES_PASSWORD=t",
		"-e",
		"POSTGRES_DB=t",
		"-p",
		`127.0.0.1:${port}:5432`,
		"postgres:18.7-alpine",
	],
	{ encoding: "utf8" },
);
if (run.status !== 0) {
	console.error(run.stderr);
	process.exit(1);
}
const id = run.stdout.trim();
try {
	for (let i = 0; i < 60; i += 1) {
		const ready = spawnSync(
			"docker",
			["exec", id, "pg_isready", "-U", "t", "-d", "t", "-h", "127.0.0.1"],
			{ encoding: "utf8" },
		);
		if (ready.status === 0) break;
		await new Promise((r) => setTimeout(r, 500));
	}
	const test = spawnSync(
		"bunx",
		["vitest", "run", "src/server/db.integration.test.ts"],
		{
			stdio: "inherit",
			env: {
				...process.env,
				TEST_DATABASE_URL: `postgresql://t:t@127.0.0.1:${port}/t`,
			},
		},
	);
	process.exitCode = test.status ?? 1;
} finally {
	spawnSync("docker", ["stop", id], { stdio: "ignore" });
}
