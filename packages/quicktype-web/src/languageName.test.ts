import { describe, expect, it } from "vitest";
import {
	defaultTargetLanguages,
	isLanguageName,
	languageNamed,
} from "quicktype-core";

import { migrateOptionsPadState, normalizeLanguageName } from "./languageName";

describe("normalizeLanguageName", () => {
	it("passes through proper language names", () => {
		expect(normalizeLanguageName("swift")).toBe("swift");
		expect(normalizeLanguageName("cs")).toBe("cs");
		expect(normalizeLanguageName("typescript")).toBe("typescript");
	});

	it("passes through language name aliases", () => {
		expect(normalizeLanguageName("csharp")).toBe("csharp");
		expect(normalizeLanguageName("ts")).toBe("ts");
		expect(normalizeLanguageName("golang")).toBe("golang");
	});

	it("maps legacy display names to language names", () => {
		expect(normalizeLanguageName("C#")).toBe("cs");
		expect(normalizeLanguageName("C++")).toBe("c++");
		expect(normalizeLanguageName("Objective-C")).toBe("objc");
		expect(normalizeLanguageName("JSON Schema")).toBe("schema");
		expect(normalizeLanguageName("TypeScript")).toBe("typescript");
	});

	it("is case-insensitive", () => {
		expect(normalizeLanguageName("SWIFT")).toBe("swift");
		expect(normalizeLanguageName("c#")).toBe("cs");
		expect(normalizeLanguageName("JAVASCRIPT")).toBe("javascript");
	});

	it("returns undefined for unknown or non-string input", () => {
		expect(normalizeLanguageName("klingon")).toBeUndefined();
		expect(normalizeLanguageName("")).toBeUndefined();
		expect(normalizeLanguageName(undefined)).toBeUndefined();
		expect(normalizeLanguageName(null)).toBeUndefined();
		expect(normalizeLanguageName(42)).toBeUndefined();
		expect(normalizeLanguageName({})).toBeUndefined();
	});

	it("normalizes every display name to something languageNamed accepts", () => {
		for (const language of defaultTargetLanguages) {
			const normalized = normalizeLanguageName(language.displayName);
			expect(normalized, language.displayName).toBeDefined();
			expect(isLanguageName(normalized!)).toBe(true);
			// languageNamed() throws on names it doesn't know — this must not.
			expect(languageNamed(normalized!).displayName).toBe(
				language.displayName,
			);
		}
	});
});

describe("migrateOptionsPadState", () => {
	const swiftOptions = { rendererOptions: { "struct-or-class": "struct" } };
	const csOptions = { rendererOptions: { namespace: "QuickType" } };

	it("keeps already-valid state intact", () => {
		const state = {
			language: "swift",
			options: { swift: swiftOptions, cs: csOptions },
		};
		expect(migrateOptionsPadState(state)).toEqual(state);
	});

	it("migrates legacy display-name state (quicktype#2883)", () => {
		const legacy = {
			language: "C#",
			options: { "C#": csOptions, "Objective-C": { rendererOptions: {} } },
		};
		expect(migrateOptionsPadState(legacy)).toEqual({
			language: "cs",
			options: { cs: csOptions, objc: { rendererOptions: {} } },
		});
	});

	it("migrated language never makes languageNamed throw", () => {
		const migrated = migrateOptionsPadState({ language: "C++" });
		expect(migrated).toBeDefined();
		expect(() => languageNamed(migrated!.language)).not.toThrow();
	});

	it("returns undefined when the language cannot be normalized", () => {
		expect(migrateOptionsPadState({ language: "klingon" })).toBeUndefined();
		expect(migrateOptionsPadState({ options: {} })).toBeUndefined();
	});

	it("returns undefined for non-object state", () => {
		expect(migrateOptionsPadState(undefined)).toBeUndefined();
		expect(migrateOptionsPadState(null)).toBeUndefined();
		expect(migrateOptionsPadState("swift")).toBeUndefined();
	});

	it("drops option entries whose key is not a known language", () => {
		const migrated = migrateOptionsPadState({
			language: "swift",
			options: { swift: swiftOptions, klingon: { rendererOptions: {} } },
		});
		expect(migrated?.options).toEqual({ swift: swiftOptions });
	});

	it("prefers proper-name entries over display-name entries", () => {
		const properOptions = { rendererOptions: { namespace: "Proper" } };
		const legacyOptions = { rendererOptions: { namespace: "Legacy" } };
		const migrated = migrateOptionsPadState({
			language: "C#",
			options: { "C#": legacyOptions, cs: properOptions },
		});
		expect(migrated?.options).toEqual({ cs: properOptions });
	});
});
