import type { LanguageFn, Mode } from "highlight.js";
import hljs from "highlight.js/lib/core";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import crystal from "highlight.js/lib/languages/crystal";
import csharp from "highlight.js/lib/languages/csharp";
import dart from "highlight.js/lib/languages/dart";
import elixir from "highlight.js/lib/languages/elixir";
import elm from "highlight.js/lib/languages/elm";
import fsharp from "highlight.js/lib/languages/fsharp";
import go from "highlight.js/lib/languages/go";
import haskell from "highlight.js/lib/languages/haskell";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import julia from "highlight.js/lib/languages/julia";
import kotlin from "highlight.js/lib/languages/kotlin";
import objectivec from "highlight.js/lib/languages/objectivec";
import ocaml from "highlight.js/lib/languages/ocaml";
import php from "highlight.js/lib/languages/php";
import plaintext from "highlight.js/lib/languages/plaintext";
import protobuf from "highlight.js/lib/languages/protobuf";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scala from "highlight.js/lib/languages/scala";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";

import blood from "./bloodLanguage";
import { findNames } from "./highlightNames";
import gleam from "./gleamLanguage";
import lean from "./leanLanguage";
import lua from "./luaLanguage";
import { openAPITokenizer } from "./openAPIHighlighter";
import pike from "./pikeLanguage";
import smithy from "./smithyLanguage";
import zig from "./zigLanguage";

/**
 * highlight.js takes any `|` in Ruby and Crystal for the start of the
 * parameters of a block, and loses its place at the union `Integer | String`.
 */
function fixUnions(language: LanguageFn): LanguageFn {
	return (api) => {
		const grammar = language(api);
		for (const mode of grammar.contains as Mode[]) {
			if (mode.className === "params") {
				mode.begin = /(?<=(?:\{|\bdo)\s*)\|(?!=)/;
			}
		}
		return grammar;
	};
}

hljs.registerLanguage("blood", blood);
hljs.registerLanguage("c", c);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("crystal", fixUnions(crystal));
hljs.registerLanguage("csharp", csharp);
hljs.registerLanguage("dart", dart);
hljs.registerLanguage("elixir", elixir);
hljs.registerLanguage("elm", elm);
hljs.registerLanguage("fsharp", fsharp);
hljs.registerLanguage("gleam", gleam);
hljs.registerLanguage("go", go);
hljs.registerLanguage("haskell", haskell);
hljs.registerLanguage("java", java);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("julia", julia);
hljs.registerLanguage("kotlin", kotlin);
hljs.registerLanguage("lean", lean);
hljs.registerLanguage("lua", lua);
hljs.registerLanguage("objectivec", objectivec);
hljs.registerLanguage("ocaml", ocaml);
hljs.registerLanguage("php", php);
hljs.registerLanguage("pike", pike);
hljs.registerLanguage("plaintext", plaintext);
hljs.registerLanguage("protobuf", protobuf);
hljs.registerLanguage("python", python);
hljs.registerLanguage("ruby", fixUnions(ruby));
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("scala", scala);
hljs.registerLanguage("smithy", smithy);
hljs.registerLanguage("swift", swift);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("zig", zig);

const LANGUAGE_TO_HLJS: Record<string, string> = {
	blood: "blood",
	cjson: "c",
	"c#": "csharp",
	"c++": "cpp",
	cpp: "cpp",
	cplusplus: "cpp",
	crystal: "crystal",
	crystallang: "crystal",
	cr: "crystal",
	cs: "csharp",
	csharp: "csharp",
	dart: "dart",
	elixir: "elixir",
	elm: "elm",
	flow: "typescript",
	"f#": "fsharp",
	fs: "fsharp",
	fsharp: "fsharp",
	gleam: "gleam",
	go: "go",
	golang: "go",
	haskell: "haskell",
	java: "java",
	javascript: "javascript",
	"javascript-prop-types": "javascript",
	js: "javascript",
	jsx: "javascript",
	"json-schema": "json",
	schema: "json",
	julia: "julia",
	kotlin: "kotlin",
	lean: "lean",
	lua: "lua",
	objc: "objectivec",
	"objective-c": "objectivec",
	objectivec: "objectivec",
	openapi: "openapi",
	ocaml: "ocaml",
	php: "php",
	pike: "pike",
	pikelang: "pike",
	proto: "protobuf",
	protobuf: "protobuf",
	py: "python",
	python: "python",
	ruby: "ruby",
	rs: "rust",
	rust: "rust",
	rustlang: "rust",
	scala3: "scala",
	smithy4a: "smithy",
	sorbet: "ruby",
	swift: "swift",
	swift4: "swift",
	ts: "typescript",
	tsx: "typescript",
	typescript: "typescript",
	"typescript-effect-schema": "typescript",
	"typescript-zod": "typescript",
	zig: "zig",
};

export function highlightLanguage(language: string): string {
	const mapped = LANGUAGE_TO_HLJS[language] ?? LANGUAGE_TO_HLJS[language.toLowerCase()];
	if (mapped !== undefined) {
		return mapped;
	}
	if (hljs.getLanguage(language) !== undefined) {
		return language;
	}
	return "plaintext";
}

interface Token {
	text: string;
	scope: string;
}

/** Scopes of highlight.js that say what is around a token, not what it is */
const containers = new Set([
	"class",
	"function",
	"operator",
	"params",
	"punctuation",
	"subst",
]);

/** Scopes that we may know better than highlight.js */
const nameScopes = /^(?:attr|built_in|property|symbol|title|type|variable)?(?:\.|$)/;

const entities: Record<string, string> = {
	"&amp;": "&",
	"&lt;": "<",
	"&gt;": ">",
	"&quot;": '"',
	"&#x27;": "'",
};

const escapes = Object.fromEntries(
	Object.entries(entities).map(([entity, char]) => [char, entity]),
);

function escapeHTML(text: string): string {
	return text.replace(/[&<>"']/g, (char) => escapes[char]);
}

/** Flattens the output of highlight.js. Each token gets its innermost scope. */
function parseTokens(html: string): Token[] {
	const tokens: Token[] = [];
	const scopes = [""];
	for (const [part, classes] of html.matchAll(
		/<span class="([^"]*)">|<\/span>|[^<]+/g,
	)) {
		if (classes !== undefined) {
			// "hljs-title class_" is the scope "title.class".
			const scope = classes
				.replace(/^hljs-/, "")
				.replace(/_+(?= |$)/g, "")
				.replaceAll(" ", ".");
			scopes.push(containers.has(scope) ? "" : scope);
		} else if (part === "</span>") {
			scopes.pop();
		} else {
			const text = part.replace(/&[^;]+;/g, (entity) => entities[entity]);
			tokens.push({ text, scope: scopes[scopes.length - 1] });
		}
	}
	return tokens;
}

function renderTokens(tokens: readonly Token[]): string {
	return tokens
		.map(({ text, scope }) => {
			const html = escapeHTML(text);
			if (scope === "") return html;
			const [first, ...rest] = scope.split(".");
			const classes = [`hljs-${first}`, ...rest.map((part) => `${part}_`)];
			return `<span class="${classes.join(" ")}">${html}</span>`;
		})
		.join("");
}

/** Gives the names in the source their scope. */
function addNames(
	tokens: readonly Token[],
	source: string,
	language: string,
): Token[] {
	const names = findNames(source, language);
	const result: Token[] = [];
	const push = (text: string, scope: string) => {
		if (text === "") return;
		// The `::` in a name that highlight.js took as one
		if (scope.startsWith("title") && !/\w/.test(text)) scope = "";
		const last = result[result.length - 1];
		if (last?.scope === scope) last.text += text;
		else result.push({ text, scope });
	};

	let next = 0;
	let tokenStart = 0;
	for (const { text, scope } of tokens) {
		const tokenEnd = tokenStart + text.length;
		let position = tokenStart;
		for (; next < names.length && names[next].start < tokenEnd; next++) {
			const { start, end, scope: nameScope, isCertain } = names[next];
			// A name can be split over tokens, when highlight.js misreads it.
			const from = Math.max(start, tokenStart);
			const to = Math.min(end, tokenEnd);
			if (
				nameScopes.test(scope) ||
				(isCertain && (scope === "keyword" || scope === "literal"))
			) {
				push(source.slice(position, from), scope);
				push(source.slice(from, to), nameScope);
				position = to;
			}
			if (end > tokenEnd) break;
		}
		push(source.slice(position, tokenEnd), scope);
		tokenStart = tokenEnd;
	}
	return result;
}

/** The scopes that look like the tokens do in the input editor */
const openAPIScopes: Record<string, string> = {
	comment: "comment",
	"constant.language": "keyword",
	"constant.numeric": "built_in",
	"openapi.method": "keyword",
	"openapi.parameter": "built_in",
	"openapi.path": "title",
	"openapi.property": "name",
	"openapi.schema": "title.class",
	"openapi.status": "built_in",
	"openapi.type": "keyword",
	string: "string",
	variable: "attr",
};

function highlightOpenAPI(source: string): string {
	let state: unknown;
	const lines = source.split("\n").map((line) => {
		const result = openAPITokenizer.getLineTokens(line, state);
		state = result.state;
		return renderTokens(
			result.tokens.map(({ type, value }) => ({
				text: value,
				scope: openAPIScopes[type] ?? "",
			})),
		);
	});
	return lines.join("\n");
}

/// Like `highlightOutput`, but each line of the result is complete by itself.
export function highlightLines(source: string, language: string): string[] {
	// `renderTokens` doesn't nest elements, so only the innermost is open
	let open = "";
	return highlightOutput(source, language)
		.split("\n")
		.map((line) => {
			const start = open;
			for (const [tag] of line.matchAll(/<span [^>]*>|<\/span>/g)) {
				open = tag === "</span>" ? "" : tag;
			}
			return `${start}${line}${open === "" ? "" : "</span>"}`;
		});
}

export function escapeText(text: string): string {
	return escapeHTML(text);
}

export function highlightOutput(source: string, language: string): string {
	const grammar = highlightLanguage(language);
	if (grammar === "openapi") return highlightOpenAPI(source);
	try {
		const { value } = hljs.highlight(source, {
			language: grammar,
			ignoreIllegals: true,
		});
		return renderTokens(addNames(parseTokens(value), source, grammar));
	} catch {
		return hljs.highlight(source, { language: "plaintext" }).value;
	}
}
