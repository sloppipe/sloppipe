import { PixelIcon } from "#/components/pixel-icons";
import type { ArtifactView } from "#/server/studio/types";
import { CopyButton, Tip } from "../ui";
import { fileUrl, formatBytes } from "./format";
import { StudioIcon } from "./icons";

export function ArtifactList({
	artifacts,
	playUrl,
}: {
	artifacts: ArtifactView[];
	playUrl: string | null;
}) {
	return (
		<ul className="divide-y">
			{artifacts.map((artifact) => (
				<li
					key={artifact.path}
					className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5"
				>
					<div className="min-w-0 flex-1 basis-48">
						<div className="flex items-center gap-1">
							<PixelIcon
								name={artifact.isDir ? "file" : "cart"}
								size={14}
								className="text-muted-foreground"
							/>
							<span
								className="min-w-0 truncate font-mono text-[0.78rem] font-medium"
								title={artifact.path}
							>
								{artifact.name}
							</span>
							<CopyButton value={artifact.path} label="Copy path" />
						</div>
						{artifact.note ? (
							<p className="text-[0.68rem] text-muted-foreground">
								{artifact.note}
							</p>
						) : null}
					</div>
					<div className="flex items-center gap-3">
						<span className="font-mono text-[0.72rem]">
							{formatBytes(artifact.bytes)}
							{artifact.changedSinceRun ? (
								<Tip
									tip={`Size differs from the run's record (${formatBytes(artifact.recordedBytes)}): rebuilt since the last test`}
								>
									<span className="ml-1 text-amber">!</span>
								</Tip>
							) : null}
						</span>
						{artifact.sha256 ? (
							<span className="inline-flex items-center">
								<Tip
									tip={`sha256 ${artifact.sha256} (${artifact.hashSource === "recorded" ? "recorded by the test run" : "computed now"})`}
								>
									<code className="font-mono text-[0.7rem] text-muted-foreground">
										{artifact.sha256.slice(0, 10)}
									</code>
								</Tip>
								<CopyButton value={artifact.sha256} label="Copy sha256" />
							</span>
						) : (
							<Tip tip="No recorded hash and the file is too large to hash here">
								<span className="font-mono text-[0.7rem] text-muted-foreground">
									no hash
								</span>
							</Tip>
						)}
						{artifact.isDir ? (
							playUrl ? (
								<a
									href={playUrl}
									target="_blank"
									rel="noreferrer"
									className="inline-flex h-7 items-center gap-1 rounded-sm border bg-card px-2 text-[0.78rem] hover:bg-muted"
									data-tip="Open the bundle in its own sandboxed tab"
								>
									<StudioIcon name="external" size={12} />
									Open
								</a>
							) : (
								<span className="w-14" />
							)
						) : (
							<a
								href={fileUrl(artifact.path, true)}
								className="inline-flex h-7 items-center gap-1 rounded-sm border bg-card px-2 text-[0.78rem] hover:bg-muted"
								data-tip="Download"
							>
								<StudioIcon name="download" size={12} />
								Get
							</a>
						)}
					</div>
				</li>
			))}
		</ul>
	);
}
