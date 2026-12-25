import { describe, expect, it } from "vitest";

import { lowercase } from "./lowercase";

describe("lowercase", () => {
	it("lowercases the first word of each sentence", () => {
		expect(lowercase("Use a map. Don't use `Foo`.")).toBe(
			"use a map. don't use `Foo`.",
		);
		expect(lowercase("Read-only properties")).toBe("read-only properties");
	});

	it("keeps names, abbreviations, and code", () => {
		for (const text of [
			"JSON strings",
			"JavaScript-style property names",
			"Objective-C support",
			"Java 8",
			"List<T>",
			"T const",
			"Newtonsoft.Json",
			"`Sendable` types",
		]) {
			expect(lowercase(text)).toBe(text);
		}
	});

	it("keeps capitals inside a sentence", () => {
		expect(lowercase("Requires C# 9 or later. For Swift.")).toBe(
			"requires C# 9 or later. for Swift.",
		);
	});
});
