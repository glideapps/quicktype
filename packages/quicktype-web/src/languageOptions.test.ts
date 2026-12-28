import { describe, expect, it } from "vitest";
import { defaultTargetLanguages } from "quicktype-core";

import { languageOptions } from "./languageOptions";

describe("languageOptions", () => {
	it("lists the popular languages first, then the rest alphabetically", () => {
		const labels = languageOptions.map((option) => option.label);
		expect(labels.slice(0, 5)).toEqual([
			"Dart",
			"TypeScript",
			"Swift",
			"C#",
			"JSON Schema",
		]);
		const rest = labels.slice(5);
		expect(rest).toEqual([...rest].sort((a, b) => a.localeCompare(b)));
	});

	it("lists every language exactly once", () => {
		expect(languageOptions.map((option) => option.value).sort()).toEqual(
			defaultTargetLanguages.map((language) => language.name).sort(),
		);
	});

	it("separates the popular languages from the rest", () => {
		expect(
			languageOptions.flatMap((option, index) =>
				option.separatorBefore ? [index] : [],
			),
		).toEqual([5]);
	});
});
