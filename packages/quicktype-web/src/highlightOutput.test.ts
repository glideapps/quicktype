import { describe, expect, it } from "vitest";

import { highlightLanguage, highlightOutput } from "./highlightOutput";

describe("highlightOutput", () => {
	it("maps quicktype language names to highlight.js languages", () => {
		expect(highlightLanguage("typescript")).toBe("typescript");
		expect(highlightLanguage("cs")).toBe("csharp");
		expect(highlightLanguage("C#")).toBe("csharp");
		expect(highlightLanguage("fs")).toBe("fsharp");
		expect(highlightLanguage("F#")).toBe("fsharp");
		expect(highlightLanguage("swift")).toBe("swift");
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
