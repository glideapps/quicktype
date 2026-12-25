import type { HLJSApi, Language } from "highlight.js";

/** highlight.js has no grammar for Gleam. */
export default function gleam(hljs: HLJSApi): Language {
	return {
		name: "Gleam",
		keywords: {
			keyword: [
				"as",
				"assert",
				"case",
				"const",
				"echo",
				"fn",
				"if",
				"import",
				"let",
				"opaque",
				"panic",
				"pub",
				"todo",
				"type",
				"use",
			],
		},
		contains: [
			hljs.C_LINE_COMMENT_MODE,
			{
				scope: "string",
				begin: '"',
				end: '"',
				contains: [hljs.BACKSLASH_ESCAPE],
			},
			{ scope: "meta", match: /@[a-z]\w*/ },
			hljs.C_NUMBER_MODE,
		],
	};
}
