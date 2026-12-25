import hljs from "highlight.js/lib/core";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import dart from "highlight.js/lib/languages/dart";
import elixir from "highlight.js/lib/languages/elixir";
import elm from "highlight.js/lib/languages/elm";
import fsharp from "highlight.js/lib/languages/fsharp";
import go from "highlight.js/lib/languages/go";
import groovy from "highlight.js/lib/languages/groovy";
import haskell from "highlight.js/lib/languages/haskell";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import objectivec from "highlight.js/lib/languages/objectivec";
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

hljs.registerLanguage("blood", blood);
hljs.registerLanguage("c", c);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("csharp", csharp);
hljs.registerLanguage("dart", dart);
hljs.registerLanguage("elixir", elixir);
hljs.registerLanguage("elm", elm);
hljs.registerLanguage("fsharp", fsharp);
hljs.registerLanguage("go", go);
hljs.registerLanguage("groovy", groovy);
hljs.registerLanguage("haskell", haskell);
hljs.registerLanguage("java", java);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("kotlin", kotlin);
hljs.registerLanguage("objectivec", objectivec);
hljs.registerLanguage("php", php);
hljs.registerLanguage("plaintext", plaintext);
hljs.registerLanguage("protobuf", protobuf);
hljs.registerLanguage("python", python);
hljs.registerLanguage("ruby", ruby);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("scala", scala);
hljs.registerLanguage("swift", swift);
hljs.registerLanguage("typescript", typescript);

const LANGUAGE_TO_HLJS: Record<string, string> = {
	blood: "blood",
	cjson: "json",
	"c#": "csharp",
	"c++": "cpp",
	cpp: "cpp",
	cplusplus: "cpp",
	crystal: "ruby",
	crystallang: "ruby",
	cr: "ruby",
	cs: "csharp",
	csharp: "csharp",
	dart: "dart",
	elixir: "elixir",
	elm: "elm",
	flow: "typescript",
	"f#": "fsharp",
	fs: "fsharp",
	fsharp: "fsharp",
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
	kotlin: "kotlin",
	objc: "objectivec",
	"objective-c": "objectivec",
	objectivec: "objectivec",
	php: "php",
	pike: "c",
	pikelang: "c",
	proto: "protobuf",
	protobuf: "protobuf",
	py: "python",
	python: "python",
	ruby: "ruby",
	rs: "rust",
	rust: "rust",
	rustlang: "rust",
	scala3: "scala",
	smithy4s: "plaintext",
	swift: "swift",
	swift4: "swift",
	ts: "typescript",
	tsx: "typescript",
	typescript: "typescript",
	"typescript-effect-schema": "typescript",
	"typescript-zod": "typescript",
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

export function highlightOutput(source: string, language: string): string {
	try {
		return hljs.highlight(source, {
			language: highlightLanguage(language),
			ignoreIllegals: true,
		}).value;
	} catch {
		return hljs.highlight(source, { language: "plaintext" }).value;
	}
}
