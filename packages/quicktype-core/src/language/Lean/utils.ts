import unicode from "unicode-properties";

import { funPrefixNamer } from "../../Naming.js";
import {
    allLowerWordStyle,
    combineWords,
    escapeNonPrintableMapper,
    firstUpperWordStyle,
    intToHex,
    isPrintable,
    legalizeCharacters,
    splitIntoWords,
    type WordStyle,
    utf32ConcatMap,
} from "../../support/Strings.js";

import { keywords } from "./constants.js";

const keywordSet: ReadonlySet<string> = new Set(keywords);

function isPartCharacter(codePoint: number): boolean {
    return (
        unicode.isAlphabetic(codePoint) ||
        ["Nd", "Pc", "Mn", "Mc"].includes(unicode.getCategory(codePoint))
    );
}

// Lean takes any name between `«` and `»`.
function quoteName(name: string): string {
    return /^[A-Za-z][A-Za-z0-9_]*$/.test(name) && !keywordSet.has(name)
        ? name
        : `«${name}»`;
}

function leanNameStyle(firstWordStyle: WordStyle, original: string): string {
    return quoteName(
        combineWords(
            splitIntoWords(original),
            legalizeCharacters(isPartCharacter),
            firstWordStyle,
            firstUpperWordStyle,
            firstWordStyle,
            firstUpperWordStyle,
            "",
            unicode.isAlphabetic,
        ),
    );
}

export const typeNamingFunction = funPrefixNamer("types", (original) =>
    leanNameStyle(firstUpperWordStyle, original),
);

/** For fields and constructors */
export const memberNamingFunction = funPrefixNamer("members", (original) =>
    leanNameStyle(allLowerWordStyle, original),
);

const stringEscape = utf32ConcatMap(
    escapeNonPrintableMapper(
        (codePoint) => codePoint <= 0xffff && isPrintable(codePoint),
        // There is no escape for more than four digits, and no need for one.
        (codePoint) =>
            codePoint <= 0xffff
                ? `\\u${intToHex(codePoint, 4)}`
                : String.fromCodePoint(codePoint),
    ),
);

export function stringLiteral(s: string): string {
    return `"${stringEscape(s)}"`;
}
