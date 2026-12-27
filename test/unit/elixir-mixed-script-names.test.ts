import { describe, expect, test } from "vitest";

import {
    helperNameStyle,
    memberNameStyle,
    simpleNameStyle,
} from "../../packages/quicktype-core/src/language/Elixir/utils.js";

// The JSON inputs run in every language, so names that only matter to Elixir's
// mixed-script check are tested here.
describe("Elixir names don't mix scripts", () => {
    test.each([
        ["name", "name"],
        ["café", "café"],
        ["価格", "価格"],
        ["가격", "가격"],
        ["ราคา", "u0e23u0e32u0e04u0e32"],
        ["цена", "u0446u0435u043du0430"],
    ])("helper function for %s", (name, expected) => {
        expect(helperNameStyle(name)).toBe(expected);
    });

    test.each([
        ["ราคา", "ราคา"],
        ["id 価格", "id_価格"],
        ["id ราคา", "id_u0e23u0e32u0e04u0e32"],
        ["цена 価格", "u0446u0435u043du0430_u4fa1u683c"],
    ])("property %s", (name, expected) => {
        expect(memberNameStyle(name)).toBe(expected);
    });

    test("enum case", () => {
        expect(simpleNameStyle("id ราคา", false)).toBe(
            "IDu0e23u0e32u0e04u0e32",
        );
    });
});
