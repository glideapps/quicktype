import { defaultTargetLanguages } from "quicktype-core";
import { describe, expect, it } from "vitest";

import {
	defaultLanguageColor,
	type IconColor,
	languageColors,
	sourceTypeColors,
	tints,
} from "./iconColors";

// --color-surface in light mode and --color-raised in dark mode, the
// lower-contrast backgrounds that icons appear on.
const lightBackground = "#fafafa";
const darkBackground = "#1c1c1c";

function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((start) => {
		const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
		return channel <= 0.04045
			? channel / 12.92
			: ((channel + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
	const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
	return (light + 0.05) / (dark + 0.05);
}

const colors: [string, IconColor][] = [
	...Object.entries(tints),
	...Object.entries(languageColors),
	...Object.entries(sourceTypeColors),
	["default", defaultLanguageColor],
];

describe("icon colors", () => {
	it.each(colors)("%s is visible in light and dark mode", (_, [light, dark]) => {
		expect(contrast(light, lightBackground)).toBeGreaterThanOrEqual(3);
		expect(contrast(dark, darkBackground)).toBeGreaterThanOrEqual(3);
	});

	it("covers every language", () => {
		expect(
			defaultTargetLanguages
				.map((language) => language.name)
				.filter((name) => !(name in languageColors)),
		).toEqual([]);
	});
});
