import { describe, expect, it } from "vitest";

import { themeFromPrefersDark } from "./theme";

describe("themeFromPrefersDark", () => {
	it("follows the system color scheme", () => {
		expect(themeFromPrefersDark(true)).toBe("dark");
		expect(themeFromPrefersDark(false)).toBe("light");
	});
});
