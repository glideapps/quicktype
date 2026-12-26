import { describe, expect, test } from "vitest";

import { camelNamingFunction as crystalTypeNamer } from "../../packages/quicktype-core/src/language/Crystal/utils.js";
import { moduleNameStyle } from "../../packages/quicktype-core/src/language/Elixir/utils.js";
import { upperNamingFunction as haskellTypeNamer } from "../../packages/quicktype-core/src/language/Haskell/utils.js";
import { constantNameStyle } from "../../packages/quicktype-core/src/language/Sorbet/utils.js";

// Names that mix scripts depend on how quicktype unites and names types, so an
// input that yields them is not something a fixture can state directly.
describe("type names that don't start with a Latin letter", () => {
    test.each([
        ["名前_element", "The_Element"],
        ["名前Element", "Element"],
        ["名前", "Empty"],
    ])("start with a letter in Haskell, Crystal and Elixir: %s", (name, expected) => {
        expect(haskellTypeNamer.nameStyle(name)).toBe(expected);
        expect(crystalTypeNamer.nameStyle(name)).toBe(expected);
        expect(moduleNameStyle(name)).toBe(expected);
    });

    test.each([
        ["É", "TheÉ"],
        ["名前", "The名前"],
        ["Name", "Name"],
    ])("start with an ASCII letter in Sorbet: %s", (name, expected) => {
        expect(constantNameStyle(name)).toBe(expected);
    });
});
