// Plain JSON values: what server functions can return across the wire.
export type Json =
	| string
	| number
	| boolean
	| null
	| Json[]
	| { [key: string]: Json };

/** Deep copy as plain JSON (dates become strings, undefined drops). */
export function jsonSafe<T = Record<string, Json>>(value: unknown): T {
	return JSON.parse(JSON.stringify(value ?? null)) as T;
}
