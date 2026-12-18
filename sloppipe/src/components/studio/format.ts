export function formatBytes(bytes: number | null | undefined): string {
	if (bytes === null || bytes === undefined) return "–";
	if (bytes < 1024) return `${bytes} B`;
	const units = ["KiB", "MiB", "GiB"];
	let value = bytes / 1024;
	let index = 0;
	while (value >= 1024 && index < units.length - 1) {
		value /= 1024;
		index += 1;
	}
	return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

const NY = new Intl.DateTimeFormat("en-US", {
	timeZone: "America/New_York",
	month: "short",
	day: "numeric",
	hour: "numeric",
	minute: "2-digit",
	hour12: true,
});

/** `Dec 17, 2:05 PM ET`; the raw value when it does not parse. */
export function formatTimeNY(iso: string | null | undefined): string {
	if (!iso) return "never";
	const ms = Date.parse(iso);
	if (Number.isNaN(ms)) return iso;
	return `${NY.format(new Date(ms))} ET`;
}

export function fileUrl(path: string, download = false): string {
	const encoded = path.split("/").map(encodeURIComponent).join("/");
	return `/api/play/f/${encoded}${download ? "?download=1" : ""}`;
}

export function passLabel(passed: number, total: number, skipped = 0): string {
	if (total === 0 && skipped === 0) return "no scenarios";
	return `${passed}/${total}${skipped ? ` +${skipped} skipped` : ""}`;
}
