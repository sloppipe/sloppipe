import {
	type KeyboardEvent,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import {
	applyFormat,
	continueList,
	type FormatKind,
	type TextState,
} from "#/lib/markdown-edit";
import { cn } from "#/lib/utils";
import { ReadMarkdown } from "./content-page";
import { Segmented } from "./segmented";

// Plain markdown editor: a textarea with a formatting toolbar and a live
// preview through @formless63/viewer-markdown (raw HTML shows as text). The
// value is never normalised: what you pass in comes back out byte for byte
// until the owner types. Rich-text editors (@formless63/editor-*) are not
// used because they rewrite HTML comments and spacing in these files.
//
//   <MarkdownEditor value={body} onChange={setBody} path="content/games/x/pages/pitch.md" onSave={save} />

const TOOLS: { kind: FormatKind; label: string; tip: string; key?: string }[] =
	[
		{ kind: "heading", label: "H", tip: "Heading" },
		{ kind: "bold", label: "B", tip: "Bold (Ctrl+B)", key: "b" },
		{ kind: "italic", label: "I", tip: "Italic (Ctrl+I)", key: "i" },
		{ kind: "code", label: "</>", tip: "Code" },
		{ kind: "link", label: "Link", tip: "Link (Ctrl+K)", key: "k" },
		{ kind: "bullet", label: "•", tip: "Bulleted list" },
		{ kind: "number", label: "1.", tip: "Numbered list" },
		{ kind: "task", label: "[ ]", tip: "Checklist" },
		{ kind: "quote", label: "❝", tip: "Quote" },
	];

type View = "write" | "preview" | "split";

export function MarkdownEditor({
	value,
	onChange,
	path = "",
	label = "Markdown",
	minRows = 12,
	disabled,
	onSave,
	placeholder,
}: {
	value: string;
	onChange: (value: string) => void;
	/** Repo path of the file, so relative links and images resolve in the preview. */
	path?: string;
	label?: string;
	minRows?: number;
	disabled?: boolean;
	/** Ctrl/Cmd+S. */
	onSave?: () => void;
	placeholder?: string;
}) {
	const [view, setView] = useState<View>("write");
	const area = useRef<HTMLTextAreaElement>(null);
	const pending = useRef<{ start: number; end: number } | null>(null);
	const id = useId();

	// biome-ignore lint/correctness/useExhaustiveDependencies: resize whenever the text or the view changes
	useLayoutEffect(() => {
		const el = area.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${Math.max(el.scrollHeight + 2, minRows * 20)}px`;
		if (pending.current) {
			el.setSelectionRange(pending.current.start, pending.current.end);
			pending.current = null;
		}
	}, [value, minRows, view]);

	useEffect(() => {
		if (window.matchMedia("(min-width: 1024px)").matches) setView("split");
	}, []);

	const commit = (next: TextState) => {
		pending.current = { start: next.start, end: next.end };
		onChange(next.text);
		area.current?.focus();
	};

	const format = (kind: FormatKind) => {
		const el = area.current;
		if (!el || disabled) return;
		commit(
			applyFormat(
				{ text: value, start: el.selectionStart, end: el.selectionEnd },
				kind,
			),
		);
	};

	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		const el = event.currentTarget;
		if ((event.ctrlKey || event.metaKey) && !event.altKey) {
			const key = event.key.toLowerCase();
			if (key === "s" && onSave) {
				event.preventDefault();
				onSave();
				return;
			}
			const tool = TOOLS.find((t) => t.key === key);
			if (tool) {
				event.preventDefault();
				format(tool.kind);
			}
			return;
		}
		if (
			event.key === "Enter" &&
			!event.shiftKey &&
			!event.nativeEvent.isComposing
		) {
			const next = continueList({
				text: value,
				start: el.selectionStart,
				end: el.selectionEnd,
			});
			if (next) {
				event.preventDefault();
				commit(next);
			}
		}
	};

	const preview = (
		<div className="min-h-32 min-w-0 overflow-x-auto px-3 py-2">
			{value.trim() ? (
				<ReadMarkdown content={value} path={path} />
			) : (
				<p className="text-[0.8rem] text-muted-foreground">
					Nothing to preview
				</p>
			)}
		</div>
	);

	return (
		<div className="rounded-md border bg-card">
			<div className="sticky top-11 z-10 flex flex-wrap items-center gap-1 border-b bg-card px-1.5 py-1 md:top-0">
				<div
					className="flex flex-wrap items-center gap-0.5"
					role="toolbar"
					aria-label={`${label} formatting`}
				>
					{TOOLS.map((tool) => (
						<button
							key={tool.kind}
							type="button"
							disabled={disabled || view === "preview"}
							data-tip={tool.tip}
							aria-label={tool.tip}
							aria-controls={id}
							onMouseDown={(event) => event.preventDefault()}
							onClick={() => format(tool.kind)}
							className={cn(
								"inline-flex h-7 min-w-7 items-center justify-center rounded-sm px-1 font-mono text-[0.75rem] text-muted-foreground hover:bg-muted hover:text-foreground",
								tool.kind === "bold" && "font-bold",
								tool.kind === "italic" && "italic",
							)}
						>
							{tool.label}
						</button>
					))}
				</div>
				<div className="ml-auto">
					<Segmented<View>
						label="Editor view"
						value={view}
						onChange={setView}
						options={[
							{ value: "write", label: "Write" },
							{ value: "preview", label: "View" },
							{
								value: "split",
								label: "Both",
								tip: "Side by side (wide screens)",
							},
						]}
					/>
				</div>
			</div>
			<div
				className={cn(view === "split" && "grid lg:grid-cols-2 lg:divide-x")}
			>
				{view !== "preview" ? (
					<textarea
						id={id}
						ref={area}
						aria-label={label}
						value={value}
						disabled={disabled}
						placeholder={placeholder}
						spellCheck
						onChange={(event) => onChange(event.target.value)}
						onKeyDown={onKeyDown}
						className="block w-full resize-none bg-transparent px-3 py-2 font-mono text-[0.82rem] leading-5 outline-none"
					/>
				) : null}
				{view !== "write" ? (
					<div
						className={cn(
							view === "split" && "hidden border-t lg:block lg:border-t-0",
						)}
					>
						{preview}
					</div>
				) : null}
			</div>
		</div>
	);
}
