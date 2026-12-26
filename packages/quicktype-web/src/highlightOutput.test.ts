import {
	defaultTargetLanguages,
	InputData,
	jsonInputForTargetLanguage,
	type LanguageName,
	quicktype,
} from "quicktype-core";
import { describe, expect, it } from "vitest";

import { highlightLanguage, highlightOutput } from "./highlightOutput";

describe("highlightOutput", () => {
	it("maps quicktype language names to highlight.js languages", () => {
		expect(highlightLanguage("typescript")).toBe("typescript");
		expect(highlightLanguage("cs")).toBe("csharp");
		expect(highlightLanguage("C#")).toBe("csharp");
		expect(highlightLanguage("fs")).toBe("fsharp");
		expect(highlightLanguage("F#")).toBe("fsharp");
		expect(highlightLanguage("gleam")).toBe("gleam");
		expect(highlightLanguage("lean")).toBe("lean");
		expect(highlightLanguage("OCaml")).toBe("ocaml");
		expect(highlightLanguage("sorbet")).toBe("ruby");
		expect(highlightLanguage("Julia")).toBe("julia");
		expect(highlightLanguage("swift")).toBe("swift");
		expect(highlightLanguage("zig")).toBe("zig");
		expect(highlightLanguage("python")).toBe("python");
	});

	it("wraps TypeScript keywords in highlight spans", () => {
		const html = highlightOutput(
			"export interface Person {\n  name: string;\n}\n",
			"typescript",
		);
		expect(html).toContain("hljs-keyword");
		expect(html).toContain("export");
		expect(html).toContain("interface");
		expect(html).not.toContain("<script");
	});
});

describe("Blood highlighting", () => {
	const span = (scope: string, text: string) =>
		`<span class="hljs-${scope}">${text}</span>`;

	it("maps blood to our own mode", () => {
		expect(highlightLanguage("blood")).toBe("blood");
		expect(highlightLanguage("Blood")).toBe("blood");
	});

	it("highlights a generated struct", () => {
		const html = highlightOutput(
			[
				"namespace quicktype",
				"",
				"@derive(std.Json)",
				"pub struct Person {",
				'    @std.Json(rename: "first-name")',
				"    pub first_name: str,",
				"    pub tags: Option<Vec<Tag>>,",
				"}",
			].join("\n"),
			"blood",
		);
		expect(html).toContain(span("meta", "@derive(std.Json)"));
		expect(html).toContain(span("keyword", "struct"));
		expect(html).toContain(span("title class_", "Person"));
		expect(html).toContain(span("string", "&quot;first-name&quot;"));
		expect(html).toContain(
			`${span("attr", "first_name")}: ${span("type", "str")}`,
		);
		expect(html).toContain(span("built_in", "Option"));
	});

	it("treats contextual keywords as names where Blood does", () => {
		const html = highlightOutput(
			"pub type: str,\nx.value.view()\ntype Id = u64",
			"blood",
		);
		expect(html).toContain(span("attr", "type"));
		expect(html).not.toContain(span("keyword", "view"));
		expect(html).toContain(span("keyword", "type"));
	});

	it("ends strings after escapes, dollar signs and nested holes", () => {
		const html = highlightOutput(
			'let a = "\\"$$5 ${f(S { x: "}" })}"\nlet b = r#"a "quoted" $x"#\nlet c = 1u64',
			"blood",
		);
		expect(html).toContain(
			span("string", "r#&quot;a &quot;quoted&quot; $x&quot;#"),
		);
		expect(html.split("\n")[2]).toBe(
			`${span("keyword", "let")} c = ${span("number", "1u64")}`,
		);
	});
});

describe("Protobuf highlighting", () => {
	it("highlights a generated message", () => {
		const html = highlightOutput(
			"message Person {\n  string name = 1;\n}",
			"protobuf",
		);
		expect(html).toContain('<span class="hljs-title class_">Person</span>');
		expect(html).toContain('<span class="hljs-type">string</span>');
	});
});

describe("OpenAPI highlighting", () => {
	it("highlights a generated schema like the input editor does", () => {
		const html = highlightOutput(
			'components:\n  schemas:\n    Pet:\n      type: object\n      properties:\n        tag:\n          $ref: "#/components/schemas/Tag"',
			"openapi",
		);
		expect(html).toContain('<span class="hljs-title class_">Pet</span>');
		expect(html).toContain('<span class="hljs-keyword">object</span>');
		expect(html).toContain('<span class="hljs-name">tag</span>');
		expect(html).toContain('<span class="hljs-title class_">Tag</span>');
	});
});

describe("Gleam highlighting", () => {
	it("highlights a generated decoder", () => {
		const html = highlightOutput(
			[
				"/// A person",
				"pub type Person {",
				"  Person(name: String)",
				"}",
				"",
				"pub fn person_decoder() -> decode.Decoder(Person) {",
				'  use name <- decode.field("a \\"name\\"", decode.string)',
				"  decode.success(Person(name:))",
				"}",
			].join("\n"),
			"gleam",
		);
		const span = (scope: string, text: string) =>
			`<span class="hljs-${scope}">${text}</span>`;
		expect(html).toContain(span("comment", "/// A person"));
		expect(html).toContain(span("keyword", "pub"));
		expect(html).toContain(span("title class_", "Person"));
		expect(html).toContain(span("attr", "name"));
		expect(html).toContain(span("built_in", "String"));
		expect(html).toContain(span("title function_", "person_decoder"));
		expect(html).toContain(
			span("string", "&quot;a \\&quot;name\\&quot;&quot;"),
		);
	});
});

describe("generated code", () => {
	const person = {
		id: 1,
		"first-name": "Ada",
		kind: "cat",
		weight: 4.5,
		born: "2020-01-01T00:00:00Z",
		home: { city: "Rome", floors: [1, 2] },
		food: [1, "fish", { grams: 20 }],
	};
	const sample = JSON.stringify([
		person,
		...Array.from({ length: 12 }, (_, i) => ({
			...person,
			kind: i % 2 === 0 ? "dog" : "cat",
			"nick-name": `Nick ${i}`,
		})),
	]);

	async function generate(lang: LanguageName): Promise<string> {
		const input = jsonInputForTargetLanguage(lang);
		await input.addSource({ name: "Person", samples: [sample] });
		const inputData = new InputData();
		inputData.addInput(input);
		const { lines } = await quicktype({ inputData, lang });
		return lines.join("\n");
	}

	function decode(html: string): string {
		return html
			.replace(/<[^>]*>/g, "")
			.replaceAll("&lt;", "<")
			.replaceAll("&gt;", ">")
			.replaceAll("&quot;", '"')
			.replaceAll("&#x27;", "'")
			.replaceAll("&amp;", "&");
	}

	/** The scopes that each occurrence of a word has */
	function scopesOf(html: string, word: string): string[] {
		const pattern = new RegExp(
			`(?:<span class="hljs-([^"]*)">)?(?<!\\w)[\`$]?${word}\`?(?!\\w)(?:</span>)?`,
			"g",
		);
		return [...html.matchAll(pattern)].map((match) => match[1] ?? "plain");
	}

	const languages = defaultTargetLanguages.map((l) => l.name as LanguageName);

	it.each(languages)("has colors for types and properties in %s", async (lang) => {
		expect(highlightLanguage(lang)).not.toBe("plaintext");

		const source = await generate(lang);
		const html = highlightOutput(source, lang);
		// Highlighting must not change the code.
		expect(decode(html)).toBe(source);

		if (lang === "schema") return;
		const code = html.replace(/<span class="hljs-(?:comment|string)">[\s\S]*?<\/span>/g,
			"",
		);
		const home =
			{ objc: "QTHome", ocaml: "home" }[lang as string] ?? "Home";
		const homeScopes =
			lang === "javascript" || lang === "javascript-prop-types"
				? []
				: scopesOf(code, home);
		expect(homeScopes).not.toContain("plain");
		if (!lang.startsWith("javascript")) {
			expect(homeScopes).toContain("title class_");
		}
		// In these, the names of properties are strings.
		if (/^(?:javascript|typescript-)/.test(lang)) return;
		const cityScopes = ["city", "City", "cityHome"].flatMap((word) =>
			scopesOf(code, word),
		);
		const propertyScopes: Partial<Record<LanguageName, string>> = {
			openapi: "name",
			php: "variable",
		};
		expect(cityScopes).toContain(propertyScopes[lang] ?? "attr");
	});

	it("knows the language of C", async () => {
		const html = highlightOutput(await generate("cjson"), "cjson");
		expect(html).toContain(
			'<span class="hljs-keyword">struct</span> <span class="hljs-title class_">Home</span>',
		);
		expect(html).toContain(
			'<span class="hljs-title function_">cJSON_ParsePerson</span>',
		);
	});

	it("colors the types in Lua annotations, but not other comments", async () => {
		const html = highlightOutput(await generate("lua"), "lua");
		expect(html).toContain(
			'---<span class="hljs-keyword">@field</span> <span class="hljs-attr">home</span> <span class="hljs-title class_">Home</span>',
		);
		expect(html).toContain('---| <span class="hljs-string">&quot;cat&quot;</span>');
		expect(html).toMatch(/<span class="hljs-comment">-- To read and write JSON/);
	});

	it("does not lose its place at a union in Ruby", () => {
		const html = highlightOutput(
			'Double = Strict::Float | Strict::Integer\nputs "a"',
			"ruby",
		);
		expect(html).toContain('<span class="hljs-string">&quot;a&quot;</span>');
	});

	it("keeps properties that are named like keywords apart from keywords", () => {
		const html = highlightOutput(
			"class Pet {\n    final DateTime when;\n}",
			"dart",
		);
		expect(html).toContain('<span class="hljs-attr">when</span>');
	});

	it("does not look for names in comments and strings", () => {
		const html = highlightOutput(
			'// The Home type\ntype Home struct {\n\tCity string `json:"Home"`\n}',
			"go",
		);
		expect(html).toContain(
			'<span class="hljs-comment">// The Home type</span>',
		);
		expect(html).toContain('<span class="hljs-string">`json:&quot;Home&quot;`</span>');
	});
});
