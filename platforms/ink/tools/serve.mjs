// Minimal static server for a built dist/ on 127.0.0.1 (a human playing locally; tests use their
// own in-process server). Prints "SERVING <url>". Stop with Ctrl-C.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const argv = process.argv.slice(2);
const opt = (k, d) => {
	const i = argv.indexOf(k);
	return i >= 0 ? argv[i + 1] : d;
};
const dir = fs.realpathSync(path.resolve(opt("--dir", "dist")));
const port = Number(opt("--port", "4173"));
export const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".txt": "text/plain; charset=utf-8", ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
	let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
	if (p.endsWith("/")) p += "index.html";
	const file = path.join(dir, path.normalize(p));
	let real = null;
	try {
		real = fs.realpathSync(file);
	} catch {}
	if (!real || !real.startsWith(dir + path.sep) || !fs.statSync(real).isFile()) {
		res.writeHead(404, { "content-type": "text/plain" });
		res.end("not found");
		return;
	}
	res.writeHead(200, { "content-type": TYPES[path.extname(real)] || "application/octet-stream", "cache-control": "no-store" });
	fs.createReadStream(real).pipe(res);
});
server.listen(port, "127.0.0.1", () => {
	console.log(`SERVING http://127.0.0.1:${server.address().port}/`);
});
