import { Markdown } from "@formless63/viewer-markdown";
import "@formless63/viewer-markdown/styles.css";
import { TextViewer } from "@formless63/viewer-media";
import { stripHtmlComments } from "#/lib/markdown-read";
import { Id } from "./ui";

// Generic content page renderer: markdown through @formless63/viewer-markdown
// (raw HTML shown as text, so files cannot inject markup), anything else as
// plain text. Relative links and images resolve against the file's folder and
// go through the read-only file route.

function fileUrl(path: string) {
	return `/api/file/${path.split("/").map(encodeURIComponent).join("/")}`;
}

export function resolveRelative(base: string, url: string): string {
	if (
		/^[a-z][a-z0-9+.-]*:/i.test(url) ||
		url.startsWith("#") ||
		url.startsWith("/")
	)
		return url;
	const parts = base.split("/").slice(0, -1);
	for (const segment of url.split("/")) {
		if (segment === "..") parts.pop();
		else if (segment !== "." && segment !== "") parts.push(segment);
	}
	const target = parts.join("/");
	return /\.(md|markdown)$/i.test(target) ? `/view/${target}` : fileUrl(target);
}

/** The one read-view for markdown: quiet typographic scale (`.sp-md` in
 *  styles.css) and HTML comments hidden (the file bytes keep them). */
export function ReadMarkdown({
	content,
	path,
}: {
	content: string;
	path?: string;
}) {
	return (
		<div className="sp-md min-w-0">
			<Markdown
				content={stripHtmlComments(content)}
				transformUrl={(url) => (path ? resolveRelative(path, url) : url)}
			/>
		</div>
	);
}

export function ContentPage({
	path,
	markdown,
	body,
	frontMatter,
}: {
	path: string;
	markdown: boolean;
	body: string;
	frontMatter: Record<string, unknown>;
}) {
	const meta = Object.entries(frontMatter).filter(
		([, value]) => value !== null && typeof value !== "object",
	);
	return (
		<article className="rounded-md border bg-card">
			<div className="flex flex-wrap items-center gap-2 border-b px-3 py-1.5">
				<Id value={path} />
				{meta.map(([key, value]) => (
					<span
						key={key}
						className="rounded-sm bg-muted px-1.5 font-mono text-[0.66rem] text-muted-foreground"
					>
						{key}: {String(value)}
					</span>
				))}
			</div>
			<div className="px-3 py-3">
				{markdown ? (
					<ReadMarkdown content={body} path={path} />
				) : (
					<TextViewer source={fileUrl(path)} name={path.split("/").pop()} />
				)}
			</div>
		</article>
	);
}
