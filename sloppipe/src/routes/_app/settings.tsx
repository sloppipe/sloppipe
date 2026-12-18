import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { PixelIcon } from "#/components/pixel-icons";
import {
	Button,
	Id,
	PageHeader,
	relativeTime,
	Section,
	StatusDot,
	Tip,
} from "#/components/ui";
import {
	getCommitService,
	getSettingsView,
	rebuildIndex,
	saveSettings,
} from "#/functions/app";
import { setAppDefault } from "#/lib/color-mode";
import { cn } from "#/lib/utils";

export const Route = createFileRoute("/_app/settings")({
	loader: async () => {
		const [view, commitService] = await Promise.all([
			getSettingsView(),
			getCommitService(),
		]);
		return { ...view, commitService };
	},
	component: Settings,
});

type Patch = {
	authEnabled?: boolean;
	extraLanOrigins?: string[];
	theme?: "system" | "light" | "dark";
	playtestWithoutSignIn?: boolean;
};

function useSave() {
	const router = useRouter();
	const [busy, setBusy] = useState(false);
	const save = async (patch: Patch, done?: string) => {
		setBusy(true);
		try {
			const result = await saveSettings({ data: patch });
			if (!result.ok) {
				toast.error(result.error);
				return false;
			}
			if (done) toast.success(done);
			await router.invalidate();
			return true;
		} catch (error) {
			toast.error(error instanceof Error ? error.message : "Save failed");
			return false;
		} finally {
			setBusy(false);
		}
	};
	return { save, busy };
}

function Row({
	label,
	tip,
	children,
}: {
	label: string;
	tip?: string;
	children: React.ReactNode;
}) {
	return (
		<div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 py-1">
			<span className="w-32 shrink-0 text-[0.78rem] text-muted-foreground">
				{tip ? (
					<Tip tip={tip} side="bottom">
						<span className="underline decoration-dotted underline-offset-2">
							{label}
						</span>
					</Tip>
				) : (
					label
				)}
			</span>
			<div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
				{children}
			</div>
		</div>
	);
}

function Switch({
	on,
	disabled,
	onChange,
	label,
	tip,
}: {
	on: boolean;
	disabled?: boolean;
	onChange: (next: boolean) => void;
	label: string;
	tip?: string;
}) {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={on}
			aria-label={label}
			disabled={disabled}
			data-tip={tip}
			onClick={() => onChange(!on)}
			className={cn(
				"chunky relative h-5 w-9 rounded-none transition-colors",
				on ? "bg-primary" : "bg-muted",
			)}
		>
			<span
				className={cn(
					"absolute top-0.5 size-3.5 bg-card ring-1 ring-border-strong transition-[left]",
					on ? "left-[1.15rem]" : "left-0.5",
				)}
			/>
		</button>
	);
}

function Settings() {
	const view = Route.useLoaderData();
	const router = useRouter();
	const { save, busy } = useSave();
	const [draft, setDraft] = useState("");
	const [rebuilding, setRebuilding] = useState(false);
	const extras = view.settings.extraLanOrigins;
	const root = view.root;
	const lastRun = view.index.lastRun;

	return (
		<>
			<PageHeader icon="settings" title="Settings" />

			<Section
				title="Access"
				tip="Install-level values (public URL, OIDC client, LAN floor) come from the stack env; the rest is stored in the database."
			>
				<Row
					label="Login"
					tip="On: every page needs a Pocket ID session. Off: LAN/Tailscale only, no login."
				>
					<Switch
						label="Require login"
						on={view.settings.authEnabled}
						disabled={
							busy || (!view.oidcConfigured && !view.settings.authEnabled)
						}
						tip={
							view.oidcConfigured
								? undefined
								: "Needs the Pocket ID client in the stack env first"
						}
						onChange={(next) =>
							void save(
								{ authEnabled: next },
								next ? "Login required" : "Login off",
							)
						}
					/>
					<span className="text-[0.78rem]">
						{view.settings.authEnabled ? "Required" : "Off (LAN only)"}
					</span>
				</Row>
				<Row
					label="Playtest links"
					tip="Shareable playtest links (Studio build page, game Feedback) open their own page, build and feedback form without signing in. Off: with login on, they need a session too. Nothing else opens."
				>
					<Switch
						label="Playtest links work without sign-in"
						on={view.settings.playtestWithoutSignIn}
						disabled={busy}
						onChange={(next) =>
							void save(
								{ playtestWithoutSignIn: next },
								next
									? "Playtest links work without sign-in"
									: "Playtest links need sign-in",
							)
						}
					/>
					<span className="text-[0.78rem]">
						{view.settings.playtestWithoutSignIn
							? "Without sign-in"
							: "Sign-in needed"}
					</span>
				</Row>
				<Row
					label="Pocket ID"
					tip="OIDC discovery URL and client, set in the stack env"
				>
					<StatusDot
						ok={view.oidcConfigured}
						tip={view.oidcConfigured ? "Configured" : "Not configured"}
					/>
					<span className="text-[0.78rem]">
						{view.oidcConfigured ? "Configured" : "Not set"}
					</span>
				</Row>
				<Row
					label="Public URL"
					tip="Requests for this host always need a session, whatever the login setting says"
				>
					{view.publicOrigin ? (
						<Id value={view.publicOrigin} />
					) : (
						<span className="text-[0.78rem] text-muted-foreground">
							Not set
						</span>
					)}
				</Row>
			</Section>

			<Section
				title="LAN origins"
				tip="With login off, only these origins are served, and every change needs one of them as its exact Origin."
			>
				<ul className="mb-2 flex flex-col gap-0.5">
					{view.floorLanOrigins.map((origin) => (
						<li key={origin} className="flex items-center gap-1.5">
							<Tip tip="From the stack env; always allowed">
								<PixelIcon
									name="lock"
									size={12}
									className="text-muted-foreground"
								/>
							</Tip>
							<Id value={origin} />
						</li>
					))}
					{extras.map((origin) => (
						<li key={origin} className="flex items-center gap-1.5">
							<button
								type="button"
								aria-label={`Remove ${origin}`}
								data-tip="Remove"
								disabled={busy}
								className="inline-flex size-4 items-center justify-center text-muted-foreground hover:text-bad"
								onClick={() =>
									void save(
										{
											extraLanOrigins: extras.filter(
												(value) => value !== origin,
											),
										},
										"Removed",
									)
								}
							>
								<PixelIcon name="cross" size={12} />
							</button>
							<Id value={origin} />
						</li>
					))}
				</ul>
				<form
					className="flex gap-2"
					onSubmit={async (event) => {
						event.preventDefault();
						if (!draft.trim()) return;
						if (
							await save(
								{ extraLanOrigins: [...extras, draft.trim()] },
								"Added",
							)
						)
							setDraft("");
					}}
				>
					<input
						value={draft}
						onChange={(event) => setDraft(event.target.value)}
						placeholder="http://host:port"
						aria-label="Add LAN origin"
						className="h-7 min-w-0 flex-1 rounded-sm border bg-background px-2 font-mono text-[0.78rem]"
					/>
					<Button
						type="submit"
						disabled={busy || !draft.trim()}
						tip="Private, loopback or Tailscale hosts only"
					>
						Add
					</Button>
				</form>
			</Section>

			<Section
				title="Theme"
				tip="Default for every device. The toggle in the corner overrides it on one device."
			>
				<div
					className="flex gap-1"
					role="radiogroup"
					aria-label="Default theme"
				>
					{(["system", "light", "dark"] as const).map((value) => (
						// biome-ignore lint/a11y/useSemanticElements: styled segmented control
						<button
							key={value}
							type="button"
							role="radio"
							aria-checked={view.settings.theme === value}
							disabled={busy}
							onClick={async () => {
								if (await save({ theme: value })) setAppDefault(value);
							}}
							className={cn(
								"inline-flex h-7 items-center gap-1.5 rounded-sm border px-2.5 text-[0.8rem] capitalize",
								view.settings.theme === value
									? "chunky bg-accent text-accent-foreground"
									: "bg-card hover:bg-muted",
							)}
						>
							<PixelIcon
								name={
									value === "system"
										? "auto"
										: value === "light"
											? "sun"
											: "moon"
								}
								size={14}
							/>
							{value}
						</button>
					))}
				</div>
			</Section>

			<Section
				title="Content root"
				tip="The mounted repo checkout. The app writes only allowlisted content paths; a host-side committer commits them."
			>
				<Row label="Path">
					<StatusDot
						ok={root.exists}
						tip={root.exists ? "Mounted" : "Missing"}
					/>
					<Id value={root.path} />
					<span className="text-[0.72rem] text-muted-foreground">
						{root.kits} kits
					</span>
				</Row>
				<Row label="Git">
					<StatusDot
						ok={root.isGitCheckout}
						tip={root.isGitCheckout ? "Git checkout" : "Not a git checkout"}
					/>
					<span className="font-mono text-[0.75rem]">
						{root.branch ?? "detached"}
					</span>
					{root.head ? <Id value={root.head} short={12} /> : null}
				</Row>
				<Row
					label="Writable"
					tip="Only content/ is mounted read-write; the rest of the checkout is read-only"
				>
					<StatusDot
						ok={root.writable}
						tip={root.writable ? "Writable" : "Read only"}
					/>
					<span className="text-[0.78rem]">
						{root.writable ? "content/ writable" : "content/ read only"}
					</span>
				</Row>
				<Row
					label="Write paths"
					tip="The only paths the app may write (docs/sloppipe/CONTENT.md); deny rules always win"
				>
					<span className="font-mono text-[0.72rem]">
						{root.writeGlobs.join("  ")}
					</span>
				</Row>
				<Row
					label="Validate"
					tip="./gametime validate on the content tree (the CLI is the reference)"
				>
					<StatusDot
						ok={view.validation.ok}
						tip={
							view.validation.error ??
							(view.validation.ok ? "Valid" : "Errors found")
						}
					/>
					<span className="text-[0.78rem]">
						{view.validation.error
							? view.validation.error
							: `${view.validation.errors} errors · ${view.validation.warnings} warnings`}
					</span>
				</Row>
				<Row
					label="Commit queue"
					tip="Saved edits wait here until the host committer commits and pushes them"
				>
					<span className="text-[0.78rem]">
						{root.pendingCommit
							? `${root.pendingCommit.paths} path(s) since ${relativeTime(root.pendingCommit.requestedAt)}`
							: "Empty"}
					</span>
				</Row>
			</Section>

			<CommitServiceSection service={view.commitService} />

			<Section
				title="Index"
				tip="A rebuildable search index of content files. Deleting it loses nothing."
			>
				<Row label="Entries">
					<span className="font-mono text-[0.78rem]">{view.index.entries}</span>
				</Row>
				<Row label="Last rebuild">
					{lastRun ? (
						<>
							<StatusDot
								ok={
									lastRun.status === "ok"
										? true
										: lastRun.status === "failed"
											? false
											: null
								}
								tip={lastRun.error ?? lastRun.status}
							/>
							<span className="text-[0.78rem]" suppressHydrationWarning>
								{lastRun.status} · {lastRun.files} files ·{" "}
								{relativeTime(lastRun.finishedAt ?? lastRun.startedAt)}
							</span>
						</>
					) : (
						<span className="text-[0.78rem] text-muted-foreground">Never</span>
					)}
				</Row>
				<div className="pt-1">
					<Button
						variant="primary"
						disabled={rebuilding || view.index.running}
						tip="Drop the index and rebuild it from the files"
						onClick={async () => {
							setRebuilding(true);
							try {
								await rebuildIndex();
								toast.success("Index rebuilt");
							} catch (error) {
								toast.error(
									error instanceof Error ? error.message : "Rebuild failed",
								);
							} finally {
								setRebuilding(false);
								await router.invalidate();
							}
						}}
					>
						<PixelIcon name="refresh" size={14} />{" "}
						{rebuilding ? "Rebuilding" : "Rebuild index"}
					</Button>
				</div>
			</Section>
		</>
	);
}

type CommitService = Awaited<ReturnType<typeof getCommitService>>;

const DOT: Record<string, boolean | null> = {
	ok: true,
	failed: false,
	error: false,
	skipped: null,
	"not-run": null,
	"not-needed": true,
	disabled: null,
};

function Result({ value, tip }: { value: string; tip?: string }) {
	return (
		<>
			<StatusDot ok={DOT[value] ?? null} tip={tip ?? value} />
			<span className="text-[0.78rem]">{value}</span>
		</>
	);
}

/** The host committer's last run, read from its status file (Settings). */
function CommitServiceSection({ service }: { service: CommitService }) {
	const { view, issues } = service;
	return (
		<div id="commit-service">
			<Section
				title="Commit service"
				tip="The host committer commits saved content, pushes, then runs validate and the plan check with the committed CLI. It writes this status after every run."
				aside={
					issues.length > 0 ? (
						<span
							className="rounded-sm bg-amber/20 px-1 font-mono text-[0.62rem] text-amber"
							data-tip={issues.map((issue) => issue.text).join(" · ")}
						>
							{issues.length}
						</span>
					) : null
				}
			>
				{view.state !== "ok" ? (
					<Row label="Status" tip={view.file}>
						<StatusDot
							ok={null}
							tip={view.state === "missing" ? "No status file" : view.error}
						/>
						<span className="text-[0.78rem]">
							{view.state === "missing" ? "No run reported" : "Unreadable"}
						</span>
						<Id value={view.file} />
					</Row>
				) : (
					<CommitServiceRows status={view.status} issues={issues} />
				)}
			</Section>
		</div>
	);
}

function CommitServiceRows({
	status,
	issues,
}: {
	status: Extract<CommitService["view"], { state: "ok" }>["status"];
	issues: CommitService["issues"];
}) {
	const stale = issues.some((issue) => issue.kind === "stale");
	return (
		<>
			<Row label="Last run" tip={status.detail ?? undefined}>
				<Result value={status.result} tip={status.detail ?? status.result} />
				<span
					className={cn(
						"text-[0.78rem]",
						stale ? "text-amber" : "text-muted-foreground",
					)}
					suppressHydrationWarning
				>
					{relativeTime(status.finishedAt)}
				</span>
				{status.reason ? (
					<span className="font-mono text-[0.72rem] text-muted-foreground">
						{status.reason}
					</span>
				) : null}
			</Row>
			<Row label="Branch" tip="The committer commits only on this branch">
				<StatusDot
					ok={status.onBranch}
					tip={status.onBranch ? "On its branch" : "Off its branch: skipping"}
				/>
				<span className="font-mono text-[0.75rem]">
					{status.branch ?? "detached"}
				</span>
				{status.head ? <Id value={status.head} short={12} /> : null}
			</Row>
			<Row label="Commits" tip="Commits made by the last run">
				{status.commits.length === 0 ? (
					<span className="text-[0.78rem] text-muted-foreground">None</span>
				) : (
					<ul className="flex min-w-0 flex-1 flex-col gap-0.5">
						{status.commits.map((commit) => (
							<li key={commit.sha} className="flex min-w-0 items-start gap-1.5">
								<Id value={commit.sha} short={7} />
								<span
									className="min-w-0 break-words text-[0.75rem]"
									title={
										commit.kind === "owner"
											? "Saved from SlopPipe"
											: "Made outside SlopPipe"
									}
								>
									<PixelIcon
										name={commit.kind === "owner" ? "pipe" : "edit"}
										size={11}
										className="mr-1 inline align-[-1px] text-muted-foreground"
									/>
									{commit.subject}
								</span>
							</li>
						))}
					</ul>
				)}
			</Row>
			<Row
				label="Push"
				tip={`git push to ${status.push.remote ?? "the remote"}`}
			>
				<Result value={status.push.result} />
				{status.push.ahead ? (
					<span className="text-[0.72rem] text-muted-foreground">
						{status.push.ahead} ahead
					</span>
				) : null}
			</Row>
			<Row
				label="Validate"
				tip="./gametime validate (committed CLI) after the commits"
			>
				<Result value={status.validate.result} />
				{typeof status.validate.errors === "number" ? (
					<span className="text-[0.72rem] text-muted-foreground">
						{status.validate.errors} errors · {status.validate.warnings ?? 0}{" "}
						warnings
					</span>
				) : null}
				{status.validate.first?.[0] ? (
					<span
						className="min-w-0 truncate font-mono text-[0.7rem] text-bad"
						title={`${status.validate.first[0].path}: ${status.validate.first[0].detail}`}
					>
						{status.validate.first[0].path}
					</span>
				) : null}
			</Row>
			<Row
				label="Plan check"
				tip="./gametime plancheck: agent edits that break a game's mode or locks"
			>
				<Result value={status.planCheck.result} />
				{status.planCheck.games.map((game) => (
					<Link
						key={game.slug}
						to="/games/$slug"
						params={{ slug: game.slug }}
						className="font-mono text-[0.75rem] text-bad underline decoration-dotted underline-offset-2"
						title={game.violations
							.map((v) => `${v.rule} ${v.path}: ${v.detail}`)
							.join("\n")}
					>
						{game.slug} ({game.violations.length})
					</Link>
				))}
			</Row>
			<Row label="Proposals" tip="Pending agent proposals in HEAD">
				{status.pendingProposals ? (
					<>
						<span className="font-mono text-[0.78rem]">
							{status.pendingProposals.total}
						</span>
						{status.pendingProposals.games.map((game) => (
							<Link
								key={game.slug}
								to="/games/$slug/proposals"
								params={{ slug: game.slug }}
								className="font-mono text-[0.72rem] text-muted-foreground underline decoration-dotted underline-offset-2"
							>
								{game.slug} ({game.count})
							</Link>
						))}
					</>
				) : (
					<span className="text-[0.78rem] text-muted-foreground">
						Not checked
					</span>
				)}
			</Row>
			<Row
				label="CLI"
				tip="The committer runs gametime from HEAD, never the working tree"
			>
				<span className="text-[0.78rem]">
					{status.cli
						? `${status.cli.source}${status.cli.rootOverride ? "" : " (via shim)"}`
						: "Not run"}
				</span>
			</Row>
		</>
	);
}
