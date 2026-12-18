import { stat } from "node:fs/promises";
import { join } from "node:path";
import { mediaKind, showsAsImage } from "#/components/moodboard/media";
import { type ReferenceInput, saveMoodboard } from "../content/owner";
import { runOwner } from "../content/owner-live.server";
import {
	listIdeas,
	listProposals,
	readBoard,
	readIdea,
} from "../content/reads";
import { contentRoot } from "../content/root";
import { parseAttachments } from "../inbox/shape";
import { filesDirOf } from "./ops";

// Area A: the per-game mood board (board.json plus files/).

async function sizeOf(root: string, file: string): Promise<number | null> {
	const info = await stat(join(root, file)).catch(() => null);
	return info?.isFile() ? info.size : null;
}

export async function moodboardView(slug: string) {
	const root = contentRoot();
	const [board, proposals, ideas] = await Promise.all([
		readBoard(root, slug),
		listProposals(root, slug),
		listIdeas(root),
	]);
	const dir = filesDirOf(slug);
	const references = await Promise.all(
		board.references.map(async (ref) => {
			const name = ref.file ?? "";
			return {
				...ref,
				media: ref.kind === "file" ? mediaKind(ref.media_type, name) : "link",
				thumb:
					ref.kind === "file" && ref.file && showsAsImage(ref.media_type, name)
						? ref.file
						: null,
				own: Boolean(ref.file?.startsWith(dir)),
				missing: ref.file ? (await sizeOf(root, ref.file)) === null : false,
			};
		}),
	);
	const unlisted = await Promise.all(
		board.unlisted.map(async (file) => ({
			file,
			name: file.split("/").pop() ?? file,
			bytes: (await sizeOf(root, file)) ?? 0,
			media: mediaKind(null, file),
			thumbable: showsAsImage(null, file),
		})),
	);
	const onBoard = new Set(board.references.map((ref) => ref.file));
	const ideaFiles: {
		idea: string;
		title: string;
		file: string;
		name: string;
		media_type: string;
		media: string;
		thumbable: boolean;
	}[] = [];
	for (const summary of ideas.filter((idea) => idea.concept === slug)) {
		const idea = await readIdea(root, summary.id);
		if (!idea) continue;
		for (const attachment of parseAttachments(idea.meta))
			if (!onBoard.has(attachment.file))
				ideaFiles.push({
					idea: summary.id,
					title: summary.title,
					file: attachment.file,
					name: attachment.name,
					media_type: attachment.media_type,
					media: attachment.kind,
					thumbable: attachment.thumbable,
				});
	}
	return {
		path: board.path,
		sha256: board.sha256,
		error: board.error,
		references,
		unlisted,
		ideaFiles,
		pendingProposals: proposals.filter(
			(proposal) => proposal.target === "moodboard",
		).length,
	};
}

export function saveBoard(input: {
	slug: string;
	references: ReferenceInput[];
	removeFiles?: string[] | undefined;
	expectedSha256?: string | null | undefined;
}) {
	return runOwner((ctx) => saveMoodboard(ctx, input));
}
