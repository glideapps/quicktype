import { describe, expect, it } from "vitest";

import JSONLint from "json-lint";

describe("JSONLint", () => {
	it("accepts hexadecimal digits in Unicode escapes", () => {
		for (const source of [
			'{"foo": "baa \\u00f6"}',
			'{"foo": "baa \\u00F6"}',
			'{"foo": "baa \\uAbCd"}',
		]) {
			expect(JSONLint(source)).not.toHaveProperty("error");
		}
	});

	it("rejects non-hexadecimal digits in Unicode escapes", () => {
		expect(JSONLint('{"foo": "baa \\u00g6"}')).toHaveProperty("error");
	});
});
