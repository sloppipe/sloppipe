// Client-side shapes for playtest feedback (CONTENT.md section 9b).

export const FEEDBACK_STATUS = [
	"open",
	"triaged",
	"addressed",
	"closed",
	"dismissed",
] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUS)[number];

export const STATUS_TIP: Record<FeedbackStatus, string> = {
	open: "New, not looked at yet",
	triaged: "Seen and sorted; still to do",
	addressed: "Someone changed something for it",
	closed: "Done",
	dismissed: "Not acting on it",
};

export const STATUS_CLASS: Record<string, string> = {
	open: "border-amber text-amber",
	triaged: "border-primary text-primary",
	addressed: "border-ok text-ok",
	closed: "text-muted-foreground",
	dismissed: "text-muted-foreground line-through",
};

export const fileHref = (path: string) =>
	`/api/file/${path.split("/").map(encodeURIComponent).join("/")}`;

/** First line of the text, for list rows. */
export function firstLine(text: string, max = 140): string {
	const line = text.trim().split("\n")[0] ?? "";
	const chars = Array.from(line);
	return chars.length > max ? `${chars.slice(0, max).join("")}…` : line;
}
