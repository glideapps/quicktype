import type { HLJSApi, Language } from "highlight.js";

/** highlight.js has no grammar for the Smithy IDL. */
export default function smithy(hljs: HLJSApi): Language {
	return {
		name: "Smithy",
		keywords: {
			keyword: [
				"apply",
				"blob",
				"boolean",
				"document",
				"enum",
				"errors",
				"for",
				"input",
				"intEnum",
				"list",
				"map",
				"metadata",
				"mixin",
				"namespace",
				"operation",
				"output",
				"resource",
				"service",
				"set",
				"string",
				"structure",
				"timestamp",
				"union",
				"use",
				"with",
			],
			literal: ["true", "false", "null"],
		},
		contains: [
			hljs.COMMENT("//", "$"),
			{ scope: "string", begin: '"""', end: '"""' },
			hljs.QUOTE_STRING_MODE,
			hljs.C_NUMBER_MODE,
			{ scope: "meta", match: /@[A-Za-z_][\w.#]*/ },
			{ scope: "meta", match: /^\$\w+/ },
		],
	};
}
