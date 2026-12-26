import {
	Anvil,
	BadgeCheck,
	Binary,
	Braces,
	Brackets,
	Code,
	Droplet,
	FileBraces,
	Files,
	Fish,
	IceCreamBowl,
	type LucideIcon,
	Waves,
} from "lucide-react";
import type { LanguageName } from "quicktype-core";
import type { ReactNode } from "react";
import {
	siC,
	siCplusplus,
	siCrystal,
	siDart,
	siEffect,
	siElixir,
	siElm,
	siFsharp,
	siGleam,
	siGo,
	siHaskell,
	siJavascript,
	siJulia,
	siKotlin,
	siLua,
	siOcaml,
	siOpenapiinitiative,
	siPhp,
	siPostman,
	siPython,
	siReact,
	siRuby,
	siRust,
	siScala,
	siSwift,
	siTypescript,
	siZig,
	siZod,
} from "simple-icons";

import {
	cssColor,
	defaultLanguageColor,
	type IconColor,
	languageColors,
	sourceTypeColors,
} from "./iconColors";
import { SourceType } from "./quicktype";

/// A single-color brand logo, drawn as one filled path.
type Logo = { path: string; viewBox?: string };

// Simple Icons has no Java or C# logo. These are from Devicon (MIT License,
// Copyright (c) 2015 konpa, https://github.com/devicons/devicon).
const java: Logo = {
	viewBox: "0 0 128 128",
	path: "M47.617 98.12c-19.192 5.362 11.677 16.439 36.115 5.969-4.003-1.556-6.874-3.351-6.874-3.351-10.897 2.06-15.952 2.222-25.844 1.092-8.164-.935-3.397-3.71-3.397-3.71zm33.189-10.46c-14.444 2.779-22.787 2.69-33.354 1.6-8.171-.845-2.822-4.805-2.822-4.805-21.137 7.016 11.767 14.977 41.309 6.336-3.14-1.106-5.133-3.131-5.133-3.131zm11.319-60.575c.001 0-42.731 10.669-22.323 34.187 6.024 6.935-1.58 13.17-1.58 13.17s15.289-7.891 8.269-17.777c-6.559-9.215-11.587-13.793 15.634-29.58zm9.998 81.144s3.529 2.91-3.888 5.159c-14.102 4.272-58.706 5.56-71.095.171-4.45-1.938 3.899-4.625 6.526-5.192 2.739-.593 4.303-.485 4.303-.485-4.952-3.487-32.013 6.85-13.742 9.815 49.821 8.076 90.817-3.637 77.896-9.468zM85 77.896c2.395-1.634 5.703-3.053 5.703-3.053s-9.424 1.685-18.813 2.474c-11.494.964-23.823 1.154-30.012.326-14.652-1.959 8.033-7.348 8.033-7.348s-8.812-.596-19.644 4.644C17.455 81.134 61.958 83.958 85 77.896zm5.609 15.145c-.108.29-.468.616-.468.616 31.273-8.221 19.775-28.979 4.822-23.725-1.312.464-2 1.543-2 1.543s.829-.334 2.678-.72c7.559-1.575 18.389 10.119-5.032 22.286zM64.181 70.069c-4.614-10.429-20.26-19.553.007-35.559C89.459 14.563 76.492 1.587 76.492 1.587c5.23 20.608-18.451 26.833-26.999 39.667-5.821 8.745 2.857 18.142 14.688 28.815zm27.274 51.748c-19.187 3.612-42.854 3.191-56.887.874 0 0 2.874 2.38 17.646 3.331 22.476 1.437 57-.8 57.816-11.436.001 0-1.57 4.032-18.575 7.231z",
};
const csharp: Logo = {
	viewBox: "0 0 128 128",
	path: "M117.5 33.5l.3-.2c-.6-1.1-1.5-2.1-2.4-2.6L67.1 2.9c-.8-.5-1.9-.7-3.1-.7-1.2 0-2.3.3-3.1.7l-48 27.9c-1.7 1-2.9 3.5-2.9 5.4v55.7c0 1.1.2 2.3.9 3.4l-.2.1c.5.8 1.2 1.5 1.9 1.9l48.2 27.9c.8.5 1.9.7 3.1.7 1.2 0 2.3-.3 3.1-.7l48-27.9c1.7-1 2.9-3.5 2.9-5.4V36.1c.1-.8 0-1.7-.4-2.6zm-53.5 70c-21.8 0-39.5-17.7-39.5-39.5S42.2 24.5 64 24.5c14.7 0 27.5 8.1 34.3 20l-13 7.5C81.1 44.5 73.1 39.5 64 39.5c-13.5 0-24.5 11-24.5 24.5s11 24.5 24.5 24.5c9.1 0 17.1-5 21.3-12.4l12.9 7.6c-6.8 11.8-19.6 19.8-34.2 19.8zM115 62h-3.2l-.9 4h4.1v5h-5l-1.2 6h-4.9l1.2-6h-3.8l-1.2 6h-4.8l1.2-6H94v-5h3.5l.9-4H94v-5h5.3l1.2-6h4.9l-1.2 6h3.8l1.2-6h4.8l-1.2 6h2.2v5zm-12.7 4h3.8l.9-4h-3.8z",
};

function logo({ path, viewBox = "0 0 24 24" }: Logo): ReactNode {
	return (
		<svg
			width={16}
			height={16}
			viewBox={viewBox}
			fill="currentColor"
			aria-hidden="true"
		>
			<path d={path} />
		</svg>
	);
}

/// For things without a recognizable logo.
function lucide(Component: LucideIcon): ReactNode {
	return <Component size={16} strokeWidth={1.5} aria-hidden="true" />;
}

const jsonSchema = lucide(FileBraces);
const openAPI = logo(siOpenapiinitiative);

const languageIcons: Partial<Record<LanguageName, ReactNode>> = {
	blood: lucide(Droplet),
	"c++": logo(siCplusplus),
	cjson: logo(siC),
	crystal: logo(siCrystal),
	cs: logo(csharp),
	dart: logo(siDart),
	elixir: logo(siElixir),
	elm: logo(siElm),
	flow: lucide(Waves),
	fs: logo(siFsharp),
	gleam: logo(siGleam),
	go: logo(siGo),
	haskell: logo(siHaskell),
	java: logo(java),
	javascript: logo(siJavascript),
	"javascript-prop-types": logo(siReact),
	julia: logo(siJulia),
	kotlin: logo(siKotlin),
	lean: lucide(BadgeCheck),
	lua: logo(siLua),
	objc: lucide(Brackets),
	openapi: openAPI,
	ocaml: logo(siOcaml),
	php: logo(siPhp),
	pike: lucide(Fish),
	protobuf: lucide(Binary),
	python: logo(siPython),
	ruby: logo(siRuby),
	rust: logo(siRust),
	scala3: logo(siScala),
	schema: jsonSchema,
	smithy4a: lucide(Anvil),
	sorbet: lucide(IceCreamBowl),
	swift: logo(siSwift),
	typescript: logo(siTypescript),
	"typescript-effect-schema": logo(siEffect),
	"typescript-zod": logo(siZod),
	zig: logo(siZig),
};

const sourceTypeIcons: Record<SourceType, ReactNode> = {
	[SourceType.JSON]: lucide(Braces),
	[SourceType.Multiple]: lucide(Files),
	[SourceType.Schema]: jsonSchema,
	[SourceType.OpenAPI]: openAPI,
	[SourceType.TypeScript]: logo(siTypescript),
	[SourceType.Postman]: logo(siPostman),
};

function colored(icon: ReactNode, color: IconColor): ReactNode {
	return (
		<span className="colored-icon" style={{ color: cssColor(color) }}>
			{icon}
		</span>
	);
}

export function sourceTypeIcon(sourceType: SourceType): ReactNode {
	return colored(sourceTypeIcons[sourceType], sourceTypeColors[sourceType]);
}

/// Languages added to quicktype-core later get a generic icon until they
/// have an entry above and in `languageColors`.
export function languageIcon(name: string): ReactNode {
	return colored(
		languageIcons[name as LanguageName] ?? lucide(Code),
		languageColors[name] ?? defaultLanguageColor,
	);
}
