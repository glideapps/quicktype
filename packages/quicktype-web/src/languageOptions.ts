import { defaultTargetLanguages, type LanguageName } from "quicktype-core";

import { languageIcon } from "./menuIcons";
import type { SelectOption } from "./ui";

// The languages copied by the most people on app.quicktype.io, September to
// December 2026, most popular first.
const popularLanguages: readonly LanguageName[] = [
	"dart",
	"typescript",
	"swift",
	"cs",
	"schema",
];

function popularity(name: string): number {
	const index = popularLanguages.indexOf(name as LanguageName);
	return index === -1 ? popularLanguages.length : index;
}

/// The language picker's options: popular languages, then a separator and
/// the rest alphabetically.
export const languageOptions: SelectOption[] = Array.from(
	defaultTargetLanguages,
)
	.sort(
		(a, b) =>
			popularity(a.name) - popularity(b.name) ||
			a.displayName.localeCompare(b.displayName),
	)
	.map((language, index) => ({
		value: language.name,
		label: language.displayName,
		icon: languageIcon(language.name),
		separatorBefore: index === popularLanguages.length,
	}));
