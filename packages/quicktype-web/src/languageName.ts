import {
	defaultTargetLanguages,
	isLanguageName,
	type LanguageName,
} from "quicktype-core";

import type { LanguageOptions, OptionsPadState } from "./types";

// Older versions of the app persisted target-language *display* names
// (e.g. "C#", "Objective-C") to localStorage, and quicktype-core's
// languageNamed() throws on anything that isn't a proper language name
// (quicktype#2883), which would blank-page returning users. Everything
// read from storage or the URL must go through this normalization.
export function normalizeLanguageName(
	name: unknown,
): LanguageName | undefined {
	if (typeof name !== "string") {
		return undefined;
	}
	if (isLanguageName(name)) {
		return name;
	}
	const lowerCaseName = name.toLowerCase();
	const language = defaultTargetLanguages.find(
		(l) =>
			l.displayName.toLowerCase() === lowerCaseName ||
			l.names.some((n) => n.toLowerCase() === lowerCaseName),
	);
	return language === undefined ? undefined : (language.name as LanguageName);
}

// Migrates a persisted OptionsPadState, normalizing the selected language
// and the keys of the per-language options map. Returns undefined if the
// state is unusable, in which case the caller should fall back to defaults.
export function migrateOptionsPadState(
	raw: unknown,
): OptionsPadState | undefined {
	if (typeof raw !== "object" || raw === null) {
		return undefined;
	}
	const state = raw as { language?: unknown; options?: unknown };

	const language = normalizeLanguageName(state.language);
	if (language === undefined) {
		return undefined;
	}

	const options: Record<string, LanguageOptions> = {};
	if (typeof state.options === "object" && state.options !== null) {
		const entries = Object.entries(state.options as Record<string, unknown>);
		// Entries already keyed by a proper language name win over entries
		// under a legacy display name for the same language.
		for (const alreadyNormalized of [true, false]) {
			for (const [key, value] of entries) {
				if (isLanguageName(key) !== alreadyNormalized) {
					continue;
				}
				const normalizedKey = normalizeLanguageName(key);
				if (normalizedKey === undefined) {
					continue;
				}
				const finalKey = alreadyNormalized ? key : normalizedKey;
				if (options[finalKey] === undefined) {
					options[finalKey] = value as LanguageOptions;
				}
			}
		}
	}

	return { ...state, language, options } as OptionsPadState;
}
