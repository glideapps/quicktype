import type { HLJSApi, Language } from "highlight.js";
import lua from "highlight.js/lib/languages/lua";

/**
 * highlight.js colors LuaLS annotations, such as `---@field name string`, as
 * comments, but they hold all of the types that we generate.
 */
export default function luaWithAnnotations(hljs: HLJSApi): Language {
	const grammar = lua(hljs);
	return {
		...grammar,
		contains: [
			{
				begin: /---(?=[@|])/,
				end: /$/,
				contains: [
					{ scope: "keyword", match: /@\w+/ },
					hljs.QUOTE_STRING_MODE,
				],
			},
			...grammar.contains,
		],
	};
}
