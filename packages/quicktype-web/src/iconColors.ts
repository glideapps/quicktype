import { SourceType } from "./quicktype";

/// A color for light mode and one for dark mode.
export type IconColor = readonly [light: string, dark: string];

/// For icons that aren't brand logos.
export const tints = {
	red: ["#dc2626", "#f87171"],
	orange: ["#ea580c", "#fb923c"],
	amber: ["#b57a00", "#fbbf24"],
	green: ["#16903e", "#4ade80"],
	teal: ["#0d9488", "#2dd4bf"],
	blue: ["#2563eb", "#60a5fa"],
	violet: ["#7c3aed", "#a78bfa"],
	pink: ["#db2777", "#f472b6"],
} as const satisfies Record<string, IconColor>;

/// Each language's own color, darkened or lightened where the original would
/// be hard to see on that background. Languages added to quicktype-core later
/// get `defaultLanguageColor` until they have an entry here.
export const languageColors: Record<string, IconColor> = {
	blood: tints.red,
	"c++": ["#00599c", "#4b9fe0"],
	cjson: ["#5c7fa3", "#a8b9cc"],
	crystal: ["#171717", "#e5e5e5"],
	cs: ["#68217a", "#c07bd6"],
	dart: ["#0175c2", "#40b6f7"],
	elixir: ["#8847b9", "#b98add"],
	elm: ["#1293d8", "#60b5cc"],
	flow: tints.amber,
	fs: ["#378bba", "#5fb4e0"],
	gleam: ["#c0369e", "#ffaff3"],
	go: ["#0095ba", "#00add8"],
	haskell: ["#5d4f85", "#a594d6"],
	java: ["#e76f00", "#f89820"],
	javascript: ["#a88f00", "#f7df1e"],
	"javascript-prop-types": ["#0891b2", "#61dafb"],
	julia: ["#9558b2", "#c08bdb"],
	kotlin: ["#7f52ff", "#a585ff"],
	lean: tints.blue,
	lua: ["#000080", "#8c9eff"],
	objc: tints.blue,
	openapi: ["#4d8a27", "#6ba539"],
	ocaml: ["#d95d0a", "#f58a42"],
	php: ["#777bb4", "#9b9fd6"],
	pike: tints.teal,
	protobuf: tints.green,
	python: ["#3776ab", "#ffd43b"],
	ruby: ["#cc342d", "#f0625b"],
	rust: ["#b7410e", "#f08a5d"],
	scala3: ["#dc322f", "#f2605d"],
	schema: tints.violet,
	smithy4a: tints.orange,
	sorbet: tints.pink,
	swift: ["#f05138", "#ff7a5c"],
	typescript: ["#3178c6", "#5ca3ee"],
	"typescript-effect-schema": ["#171717", "#e5e5e5"],
	"typescript-zod": ["#2f6fe0", "#408aff"],
	zig: ["#c47f00", "#f7a41d"],
};

export const defaultLanguageColor: IconColor = tints.pink;

export const sourceTypeColors: Record<SourceType, IconColor> = {
	[SourceType.JSON]: tints.amber,
	[SourceType.Multiple]: tints.pink,
	[SourceType.Schema]: tints.violet,
	[SourceType.OpenAPI]: languageColors.openapi,
	[SourceType.TypeScript]: languageColors.typescript,
	[SourceType.Postman]: ["#e8562a", "#ff6c37"],
};

/// The CSS color that follows the page's color scheme. Browsers without
/// `light-dark()` ignore it, and the icon keeps the color of its text.
export function cssColor([light, dark]: IconColor): string {
	return `light-dark(${light}, ${dark})`;
}
