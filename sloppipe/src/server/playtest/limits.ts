// A simple in-memory sliding-window rate limit for playtest feedback POSTs
// (per link and per client). It resets on restart; the per-link response cap
// in the database is the durable limit.

export class RateLimiter {
	private hits = new Map<string, number[]>();

	constructor(
		private readonly limit: number,
		private readonly windowMs: number,
		private readonly maxKeys = 10_000,
	) {}

	/** Record one hit for `key`; false when the key is over its limit (the hit is not recorded). */
	take(key: string, now = Date.now()): boolean {
		const since = now - this.windowMs;
		const list = (this.hits.get(key) ?? []).filter((at) => at > since);
		if (list.length >= this.limit) {
			this.hits.set(key, list);
			return false;
		}
		list.push(now);
		this.hits.delete(key);
		this.hits.set(key, list);
		if (this.hits.size > this.maxKeys) {
			const oldest = this.hits.keys().next().value;
			if (oldest !== undefined) this.hits.delete(oldest);
		}
		return true;
	}
}

/** The client a request came from: the proxy's forwarded address, else "direct". Coarse on purpose. */
export function clientKey(headers: Headers): string {
	const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
	const real = headers.get("x-real-ip")?.trim();
	return (forwarded || real || "direct").slice(0, 64);
}
