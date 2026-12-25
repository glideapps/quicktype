import { describe, expect, it } from "vitest";
import { defaultTargetLanguages } from "quicktype-core";

import { optionText, textForOption } from "./optionText";

const definitions = defaultTargetLanguages.flatMap((language) =>
	language.optionDefinitions.map((def) => ({ language, def })),
);

describe("optionText", () => {
	it("only describes options that quicktype-core has", () => {
		const known = new Set(
			definitions.flatMap(({ language, def }) => [
				def.name,
				`${language.name}:${def.name}`,
			]),
		);
		expect(Object.keys(optionText).filter((key) => !known.has(key))).toEqual(
			[],
		);
	});

	it("names every value of an enum option, or none of them", () => {
		for (const { language, def } of definitions) {
			const { values } = textForOption(language.name, def);
			if (values !== undefined) {
				expect(
					Object.keys(values).sort(),
					`${language.name}:${def.name}`,
				).toEqual(Object.keys(def.values ?? {}).sort());
			}
		}
	});

	it("falls back to quicktype-core's description", () => {
		expect(
			textForOption("swift", { name: "brand-new", description: "New option" }),
		).toEqual({ label: "New option" });
	});
});
