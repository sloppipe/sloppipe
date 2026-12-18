import { redactJson } from "@formless63/json-redact";

/** One JSON line per event on stdout, secrets redacted by key name. */
export function log(event: Record<string, unknown>): void {
	const line = redactJson({ time: new Date().toISOString(), ...event });
	process.stdout.write(`${JSON.stringify(line)}\n`);
}
