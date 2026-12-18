// The public playtest page: one self-contained HTML document, no scripts, no
// external requests except the build frame and downloads under the same
// token prefix. Every value from content or the link record is escaped.

const ESCAPES: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
};

export function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (c) => ESCAPES[c] as string);
}

export interface PlaytestPageInput {
	prefix: string;
	gameTitle: string;
	label: string;
	build: { title: string; kit: string | null; target: string | null };
	play: boolean;
	downloads: {
		n: number;
		name: string;
		bytes: number | null;
		sha256: string | null;
	}[];
	state: "active" | "full";
	sent: boolean;
	error: string | null;
	expires: string;
	limits: { name: number; text: number };
}

const STYLE = `
:root{color-scheme:light dark;--bg:#f6f3ea;--fg:#1d1b16;--muted:#6b665a;--card:#fffdf7;--line:#d9d3c3;--accent:#2f6f5e;--bad:#a33a2a}
@media (prefers-color-scheme:dark){:root{--bg:#16150f;--fg:#ece7da;--muted:#a39d8e;--card:#201e17;--line:#3a372d;--accent:#7cc4ad;--bad:#e0806f}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.45 system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:14px}
h1{font-size:1.25rem;margin:0}h2{font-size:.8rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:18px 0 6px}
.sub{color:var(--muted);font-size:.85rem;margin:2px 0 0}
.card{background:var(--card);border:1.5px solid var(--line);border-radius:6px;padding:10px}
.frame{position:relative;width:100%;aspect-ratio:16/10;border:1.5px solid var(--line);border-radius:6px;overflow:hidden;background:#000}
.frame iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
pre{white-space:pre-wrap;margin:0;font:inherit}
ul{list-style:none;margin:0;padding:0}li{padding:6px 0;border-top:1px solid var(--line)}li:first-child{border-top:0}
a{color:var(--accent)}code{font:12px ui-monospace,monospace;word-break:break-all;color:var(--muted)}
label{display:block;font-size:.8rem;color:var(--muted);margin:8px 0 3px}
input,textarea,select{width:100%;font:inherit;color:var(--fg);background:var(--bg);border:1.5px solid var(--line);border-radius:4px;padding:7px}
textarea{min-height:120px;resize:vertical}
.stars{display:flex;gap:4px;flex-wrap:wrap}.stars label{margin:0;display:flex;align-items:center;gap:3px;color:var(--fg);font-size:.9rem;border:1.5px solid var(--line);border-radius:4px;padding:4px 8px}
.stars input{width:auto}
button{margin-top:10px;font:inherit;font-weight:600;color:#fff;background:var(--accent);border:0;border-radius:4px;padding:9px 16px}
@media (prefers-color-scheme:dark){button{color:#10140f}}
.note{padding:8px 10px;border-radius:4px;border:1.5px solid var(--accent);margin:10px 0}.err{border-color:var(--bad);color:var(--bad)}
`;

function bytes(n: number | null): string {
	if (n === null) return "";
	if (n < 1024) return `${n} B`;
	if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
	return `${(n / 1024 / 1024).toFixed(1)} MiB`;
}

export function renderPlaytestPage(input: PlaytestPageInput): string {
	const e = escapeHtml;
	const meta = [input.build.kit, input.build.target]
		.filter(Boolean)
		.join(" · ");
	const play = input.play
		? `<h2>Play</h2><div class="frame"><iframe src="${e(input.prefix)}play/index.html" title="${e(input.gameTitle)}" sandbox="allow-scripts allow-pointer-lock" allow="fullscreen; gamepad; autoplay" referrerpolicy="no-referrer"></iframe></div>`
		: "";
	const downloads = input.downloads.length
		? `<h2>Download</h2><div class="card"><ul>${input.downloads
				.map(
					(d) =>
						`<li><a href="${e(input.prefix)}download/${d.n}" download>${e(d.name)}</a> <span class="sub">${e(bytes(d.bytes))}</span>${d.sha256 ? `<br><code>sha256 ${e(d.sha256)}</code>` : ""}</li>`,
				)
				.join("")}</ul></div>`
		: "";
	const form =
		input.state === "full"
			? `<div class="note">This playtest has all the responses it asked for. Thanks!</div>`
			: `<form method="post" action="${e(input.prefix)}feedback" class="card" accept-charset="utf-8">
<label for="who">Name (optional)</label><input id="who" name="who" maxlength="${input.limits.name}" autocomplete="nickname">
<label>Rating</label><div class="stars">${[1, 2, 3, 4, 5]
					.map(
						(n) =>
							`<label><input type="radio" name="rating" value="${n}">${n}</label>`,
					)
					.join("")}</div>
<label for="text">What did you think?</label><textarea id="text" name="text" required maxlength="${input.limits.text}"></textarea>
<button type="submit">Send feedback</button></form>`;
	return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="same-origin">
<link rel="icon" href="data:,"><title>${e(input.gameTitle)} · playtest</title><style>${STYLE}</style></head>
<body><main>
<h1>${e(input.gameTitle)}</h1>
<p class="sub">${e(input.label)}${meta ? ` · ${e(meta)}` : ""} · open until ${e(input.expires)}</p>
${input.sent ? `<div class="note">Thanks, your feedback was sent.</div>` : ""}
${input.error ? `<div class="note err">${e(input.error)}</div>` : ""}
${play}${downloads}
<h2>Feedback</h2>
${form}
</main></body></html>
`;
}

export function renderPlaytestNotice(title: string, detail: string): string {
	const e = escapeHtml;
	return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><link rel="icon" href="data:,"><title>${e(title)}</title><style>${STYLE}</style></head>
<body><main><h1>${e(title)}</h1><p class="sub">${e(detail)}</p></main></body></html>
`;
}
