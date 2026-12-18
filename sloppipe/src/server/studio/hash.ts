import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

/** Files larger than this are not hashed on demand (a recorded hash is shown instead). */
export const MAX_HASH_BYTES = 64 * 1024 * 1024;

const cache = new Map<string, string>();

export async function sha256File(
	abs: string,
	size: number,
	mtimeMs: number,
): Promise<string | null> {
	if (size > MAX_HASH_BYTES) return null;
	const key = `${abs}\0${size}\0${mtimeMs}`;
	const hit = cache.get(key);
	if (hit) return hit;
	const hash = createHash("sha256");
	for await (const chunk of createReadStream(abs)) hash.update(chunk);
	const hex = hash.digest("hex");
	if (cache.size > 500) cache.clear();
	cache.set(key, hex);
	return hex;
}
