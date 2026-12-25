import { describe, expect, it } from "vitest";

import {
	type HighlightState,
	openAPITokenizer,
	type Token,
} from "./openAPIHighlighter";
import library from "./samples/library.yaml?raw";

function highlight(source: string): Token[] {
	let state: HighlightState | undefined;
	return source.split("\n").flatMap((line) => {
		const result = openAPITokenizer.getLineTokens(line, state);
		state = result.state;
		// Ace needs every character, or the cursor is in the wrong place.
		expect(result.tokens.map((t) => t.value).join("")).toBe(line);
		return result.tokens;
	});
}

function types(source: string, value: string): string[] {
	return highlight(source)
		.filter((token) => token.value.replace(/^"|"$/g, "") === value)
		.map((token) => token.type);
}

const document = {
	openapi: "3.1.0",
	paths: {
		"/pets/{id}": {
			get: {
				responses: {
					"200": { $ref: "#/components/responses/Pet" },
					default: { description: "Error" },
				},
			},
		},
	},
	components: {
		schemas: {
			Pet: {
				type: ["object", "null"],
				required: ["get"],
				properties: {
					type: { type: "string", default: "cat" },
					get: { type: "integer", maximum: 5 },
					properties: { type: "object", example: { type: "x" } },
				},
			},
		},
	},
};

const yaml = `# Pets
openapi: 3.1.0
paths:
  /pets/{id}:
    get:
      responses:
        "200":
          $ref: '#/components/responses/Pet'
        default: { description: Error }
components:
  schemas:
    Pet:
      type: [object, "null"]
      required:
      - get
      properties:
        type:
          type: string
          default: cat
        get:
          type: integer
          maximum: 5 # years
        properties:
          type: object
          example:
            type: x
`;

describe("openAPITokenizer", () => {
	it.each([
		["YAML", yaml],
		["JSON", JSON.stringify(document, null, 2)],
		["minified JSON", JSON.stringify(document)],
	])("tells names from keywords in %s", (_name, source) => {
		const property = "openapi.property";
		expect(types(source, "/pets/")).toContain("openapi.path");
		expect(types(source, "{id}")).toEqual(["openapi.parameter"]);
		expect(types(source, "200")).toEqual(["openapi.status"]);
		// The method, the required property, and the property
		expect(types(source, "get")).toEqual(["openapi.method", property, property]);
		// `Pet` is a reference and a definition.
		expect(types(source, "Pet")).toEqual(["openapi.schema", "openapi.schema"]);
		expect(types(source, "type")).toEqual([
			"variable",
			property,
			"variable",
			"variable",
			"variable",
			"variable",
		]);
		expect(types(source, "properties")).toEqual(["variable", property]);
		expect(types(source, "integer")).toEqual(["openapi.type"]);
		expect(types(source, "default")).toEqual(["openapi.status", "variable"]);
		expect(types(source, "cat")).toEqual(["string"]);
		expect(types(source, "x")).toEqual(["string"]);
		expect(types(source, "5")).toEqual(["constant.numeric"]);
	});

	it("keeps strings of several lines together", () => {
		const source = `info:
  description: |
    # Not a comment

    get: not a key
  title: "One
    two: three"
  version: 1.0.0`;
		expect(types(source, "    # Not a comment")).toEqual(["string"]);
		expect(types(source, "    get: not a key")).toEqual(["string"]);
		expect(types(source, "    two: three")).toEqual(["string"]);
		expect(types(source, "title")).toEqual(["variable"]);
		expect(types(source, "version")).toEqual(["variable"]);
	});

	it("handles punctuation in values", () => {
		const source = "servers:\n  - url: https://example.com/#top # Main";
		expect(types(source, "https://example.com/#top")).toEqual(["string"]);
		expect(types(source, "# Main")).toEqual(["comment"]);
	});

	it("leaves nothing in the sample without a color", () => {
		const plain = highlight(library).filter(
			(token) => token.type === "text" && token.value.trim() !== "",
		);
		expect(plain).toEqual([]);
	});

	it("accepts anything people type", () => {
		for (const text of [']}"', "{", "{]", "a: {b", ": :", "- - -", "a: 'b", "\t- ?", "@`%"]) {
			highlight(`${text}\n${text}\nx: 1`);
		}
	});

	it("is fast on long lines", () => {
		const start = performance.now();
		highlight(JSON.stringify(Array(20000).fill(document)));
		highlight(`a: ${"b ".repeat(100000)}:`);
		highlight(`${"b ".repeat(100000)}#`);
		expect(performance.now() - start).toBeLessThan(2000);
	});
});
