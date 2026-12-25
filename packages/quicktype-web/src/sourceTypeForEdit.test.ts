import { describe, expect, it } from "vitest";

import { SourceType } from "./quicktype";
import { sourceTypeForEdit } from "./sourceTypeForEdit";

describe("sourceTypeForEdit", () => {
	const { JSON, Multiple, OpenAPI, Schema, TypeScript } = SourceType;
	const yaml = "openapi: 3.0.3\npaths: {}";

	it("recognizes OpenAPI", () => {
		for (const type of [JSON, Schema, TypeScript, OpenAPI]) {
			expect(sourceTypeForEdit(type, yaml, true)).toBe(OpenAPI);
			expect(sourceTypeForEdit(type, '{"swagger": "2.0"}', false)).toBe(
				OpenAPI,
			);
		}
		expect(sourceTypeForEdit(Multiple, yaml, true)).toBe(Multiple);
	});

	it("keeps the type for other text", () => {
		for (const type of [JSON, Schema, TypeScript]) {
			expect(sourceTypeForEdit(type, '{"a": 1}', true)).toBe(type);
		}
	});

	it("goes back to JSON only when everything is replaced", () => {
		expect(sourceTypeForEdit(OpenAPI, '{"a": 1}', true)).toBe(JSON);
		expect(sourceTypeForEdit(OpenAPI, '// A\n{"a": 1}', true)).toBe(JSON);
		expect(sourceTypeForEdit(OpenAPI, '{"a": 1}', false)).toBe(OpenAPI);
		expect(sourceTypeForEdit(OpenAPI, "open: 3.0.3", true)).toBe(OpenAPI);
	});
});
