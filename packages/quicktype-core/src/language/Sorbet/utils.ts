import unicode from "unicode-properties";

import {
    allLowerWordStyle,
    allUpperWordStyle,
    combineWords,
    firstUpperWordStyle,
    isAscii,
    isLetterOrUnderscoreOrDigit,
    legalizeCharacters,
    splitIntoWords,
} from "../../support/Strings.js";

function isPartCharacter(codePoint: number): boolean {
    return (
        unicode.isAlphabetic(codePoint) ||
        ["Nd", "Pc", "Mn", "Mc"].includes(unicode.getCategory(codePoint))
    );
}

// Ruby only takes names that start with an uppercase letter for constants, and
// Sorbet only takes an ASCII one.
function isConstantStartCharacter(codePoint: number): boolean {
    return isAscii(codePoint) && unicode.getCategory(codePoint) === "Lu";
}

/** The name of a type or of an enum case. */
export function constantNameStyle(original: string): string {
    return combineWords(
        splitIntoWords(original),
        legalizeCharacters(isPartCharacter),
        firstUpperWordStyle,
        firstUpperWordStyle,
        allUpperWordStyle,
        allUpperWordStyle,
        "",
        isConstantStartCharacter,
    );
}

/** The name of a property, in which `T::Struct` only allows ASCII. */
export function propertyNameStyle(original: string): string {
    return combineWords(
        splitIntoWords(original),
        legalizeCharacters((c) => isAscii(c) && isLetterOrUnderscoreOrDigit(c)),
        allLowerWordStyle,
        allLowerWordStyle,
        allLowerWordStyle,
        allLowerWordStyle,
        "_",
        (c) => c >= 0x61 && c <= 0x7a,
    );
}
