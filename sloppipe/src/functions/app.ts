import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

// App-wide server functions only (shell, settings, index, generic file view).
// Each area has its own file in src/functions/ (games, inbox, moodboard,
// pages, changes, goals, proposals, game-settings, notes, studio) backed by
// src/server/<area>/. Implementations load lazily so server-only modules
// (fs, git, pg) never reach the client bundle.

const api = () => import("#/server/api.server");

export const getShellInfo = createServerFn({ method: "GET" }).handler(
	async () => (await api()).shellInfo(),
);

/** The host committer's status file and the issues the shell banner shows. */
export const getCommitService = createServerFn({ method: "GET" }).handler(
	async () =>
		(
			await import("#/server/commit-status/commit-status.server")
		).commitServiceStatus(),
);

export const getSettingsView = createServerFn({ method: "GET" }).handler(
	async () => (await api()).settingsView(),
);

const settingsPatch = z.object({
	authEnabled: z.boolean().optional(),
	extraLanOrigins: z.array(z.string().max(200)).max(64).optional(),
	theme: z.enum(["system", "light", "dark"]).optional(),
	playtestWithoutSignIn: z.boolean().optional(),
});

export const saveSettings = createServerFn({ method: "POST" })
	.validator((value: unknown) => settingsPatch.parse(value))
	.handler(async ({ data }) => (await api()).updateSettings(data));

export const rebuildIndex = createServerFn({ method: "POST" }).handler(
	async () => (await api()).startIndexRebuild(),
);

export const getPage = createServerFn({ method: "GET" })
	.validator((value: unknown) =>
		z.object({ path: z.string().min(1).max(1024) }).parse(value),
	)
	.handler(async ({ data }) => (await api()).pageView(data.path));
