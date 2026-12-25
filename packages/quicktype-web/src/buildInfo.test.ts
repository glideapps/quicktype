import { describe, expect, it } from "vitest";

import { parseDescription } from "../build-info";

describe("parseDescription", () => {
	it("parses a build of a release", () => {
		expect(parseDescription("v26.1.1-0-g62fbbb2")).toEqual({
			version: "26.1.1",
			commitsSinceRelease: 0,
		});
	});

	it("parses a build ahead of a prerelease", () => {
		expect(parseDescription("v27.0.0-pre1-12-g3ee3e03")).toEqual({
			version: "27.0.0-pre1",
			commitsSinceRelease: 12,
		});
	});

	it("rejects anything else", () => {
		expect(() => parseDescription("3ee3e03")).toThrow();
	});
});
