import type { HLJSApi, Language, Mode } from "highlight.js";

// highlight.js has no Blood grammar, so this is ours. It follows the official
// TextMate grammar: github.com/anomalyco/blood/tree/dev/editors/textmate

const KEYWORDS = [
	"as",
	"assert",
	"break",
	"bundle",
	"catch",
	"const",
	"continue",
	"default",
	"defer",
	"dyn",
	"else",
	"ensures",
	"enum",
	"errdefer",
	"extern",
	"fail",
	"fails",
	"fn",
	"for",
	"from",
	"if",
	"impl",
	"in",
	"is",
	"layer",
	"let",
	"linear",
	"loop",
	"match",
	"move",
	"mut",
	"namespace",
	"needs",
	"priv",
	"prop",
	"provide",
	"pub",
	"quote",
	"recur",
	"region",
	"requires",
	"return",
	"service",
	"shareable",
	"struct",
	"test",
	"trait",
	"try",
	"type",
	"view",
	"where",
	"while",
];

const SCALAR_TYPES = [
	"bool",
	"str",
	"u8",
	"u16",
	"u32",
	"u64",
	"i8",
	"i16",
	"i32",
	"i64",
	"f16",
	"f32",
	"f64",
];

const IDENT = "(?:r#)?[A-Za-z_][A-Za-z0-9_]*";
const LOWER_IDENT = "[a-z_][A-Za-z0-9_]*";
// Followed by an argument list, with or without type arguments: `f(x)`, `f<T>(x)`
const BEFORE_CALL = "(?=(?:<[^()\\n]*>)?\\()";

export default function blood(hljs: HLJSApi): Language {
	const ESCAPE: Mode = {
		scope: "char.escape",
		match: /\\(?:["'\\nrt0]|x[0-9a-fA-F]{2}|u\{\+?[0-9a-fA-F]+\})/,
	};
	// `$$` is a literal dollar sign
	const DOLLAR: Mode = { scope: "char.escape", match: /\$\$/ };
	const NAME_HOLE: Mode = { scope: "subst", match: /\$[A-Za-z_][A-Za-z0-9_]*/ };
	const EXPRESSION_HOLE: Mode = {
		scope: "subst",
		begin: /\$\{/,
		end: /\}/,
		contains: [], // Filled in below, since holes nest
	};
	const INTERPOLATED = [ESCAPE, DOLLAR, EXPRESSION_HOLE, NAME_HOLE];

	const STRING: Mode = {
		scope: "string",
		variants: [
			{ match: /\br(#*)"[\s\S]*?"\1/ },
			{
				begin: /"""(?=[ \t]*$)/,
				end: /^[ \t]*"""(?!")/,
				contains: INTERPOLATED,
			},
			{ begin: /\b[bc]"/, end: /"/, contains: [ESCAPE] },
			{ begin: /"/, end: /"/, contains: INTERPOLATED },
			{
				match:
					/'(?:\\(?:["'\\nrt0]|x[0-9a-fA-F]{2}|u\{\+?[0-9a-fA-F]+\})|[^\\'\n\r])'/,
			},
		],
	};

	const NUMBER: Mode = {
		scope: "number",
		relevance: 0,
		variants: [
			{ match: /\b0[xX][0-9a-fA-F_]+?(?:[ui](?:8|16|32|64))?\b/ },
			{ match: /\b0[oO][0-7_]+(?:[ui](?:8|16|32|64))?\b/ },
			{ match: /\b0[bB][01_]+(?:[ui](?:8|16|32|64))?\b/ },
			{
				match:
					/\b[0-9][0-9_]*(?:\.[0-9][0-9_]*)?(?:[eE][+-]?[0-9][0-9_]*)?(?:[ui](?:8|16|32|64)|f(?:32|64))?\b/,
			},
		],
	};

	const ATTRIBUTE: Mode = {
		scope: "meta",
		variants: [
			{
				begin: /@#?[A-Za-z_][A-Za-z0-9_.]*\(/,
				end: /\)/,
				contains: [
					STRING,
					{ begin: /\(/, end: /\)/, contains: [STRING, "self"] },
				],
			},
			{ match: /@#?[A-Za-z_][A-Za-z0-9_.]*/ },
		],
	};

	// Many Blood keywords are contextual (`type`, `from`, `view`, ...) and are
	// ordinary names in the positions below. These modes have to match first.
	const NAMES: Mode[] = [
		// `pub type: str`
		{
			match: [/\b(?:pub|priv)/, /[ \t]+/, new RegExp(`${IDENT}(?=\\s*:)`)],
			scope: { 1: "keyword", 3: "attr" },
		},
		// `name: str` on its own line
		{
			match: [/^[ \t]*/, new RegExp(`${IDENT}(?=\\s*:)`)],
			scope: { 2: "attr" },
		},
		// Parameters, and fields within a line
		{ match: new RegExp(`\\b${IDENT}(?=\\s*:)`), relevance: 0 },
		{
			match: [/\bfn/, /\s+/, new RegExp(IDENT)],
			scope: { 1: "keyword", 3: "title.function" },
		},
		{
			match: [/\bnamespace/, /[ \t]+/, /[A-Za-z_][A-Za-z0-9_.]*/],
			scope: { 1: "keyword", 3: "title.class" },
		},
		{ match: /\.\.[.=]?/, relevance: 0 },
		{
			match: [/\./, new RegExp(LOWER_IDENT + BEFORE_CALL)],
			scope: { 2: "title.function.invoke" },
			relevance: 0,
		},
		{ match: new RegExp(`\\.${LOWER_IDENT}`), relevance: 0 },
		{ match: /\br#[A-Za-z_][A-Za-z0-9_]*/, relevance: 0 },
	];

	// Keywords only in front of the block or arguments they introduce
	const CONCURRENCY: Mode = {
		scope: "keyword",
		match:
			/\b(?:(?:scope|fork|all|race_ok|race)(?=\s*\{)|scope(?=\s*\(\s*max_concurrency\s*=)|with_timeout(?=\s*\())/,
	};

	const CALL: Mode = {
		scope: "title.function.invoke",
		match: new RegExp(
			`\\b(?!(?:${KEYWORDS.join("|")}|self)\\b)${LOWER_IDENT}${BEFORE_CALL}`,
		),
		relevance: 0,
	};

	const TYPES: Mode[] = [
		{ scope: "variable.language", match: /\bSelf\b/ },
		{
			scope: "built_in",
			match: /\b(?:Box|Map|NotFound|Option|Ordering|Set|Vec)\b/,
		},
		{ scope: "type", match: /\b(?:simd|buf)(?=\s*<)/ },
		{
			scope: "title.class",
			match: /\b[A-Z][A-Za-z0-9_]*\b/,
			relevance: 0,
		},
	];

	const keywords = {
		keyword: KEYWORDS,
		literal: ["true", "false"],
		type: SCALAR_TYPES,
		"variable.language": ["self"],
	};

	const contains: Mode[] = [
		// Blood has no block comments
		hljs.C_LINE_COMMENT_MODE,
		ATTRIBUTE,
		STRING,
		EXPRESSION_HOLE,
		NAME_HOLE,
		...NAMES,
		CONCURRENCY,
		CALL,
		...TYPES,
		NUMBER,
	];

	EXPRESSION_HOLE.keywords = keywords;
	EXPRESSION_HOLE.contains = [
		{ begin: /\{/, end: /\}/, keywords, contains: ["self", ...contains] },
		...contains,
	];

	return {
		name: "Blood",
		keywords,
		contains: [hljs.SHEBANG(), ...contains],
	};
}
