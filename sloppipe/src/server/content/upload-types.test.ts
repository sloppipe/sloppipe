import { describe, expect, it } from "vitest";
import { UPLOAD_TYPES } from "./allowlist";
import uploadTypes from "./upload-types.json";

// One list of accepted upload types (B10): upload.ts and the CLI's `--file`
// read upload-types.json. allowlist.ts still exports its own copy; this fails
// the moment the two drift.
describe("upload types", () => {
	it("allowlist.ts UPLOAD_TYPES equals the shared upload-types.json", () => {
		expect(uploadTypes.contract).toBe(1);
		expect({ ...UPLOAD_TYPES }).toEqual(uploadTypes.types);
		expect(Object.keys(uploadTypes.types)).not.toContain("svg");
		expect(Object.keys(uploadTypes.types)).not.toContain("html");
	});
});
