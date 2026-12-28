import { funPrefixNamer } from "../../Naming.js";
import {
    allLowerWordStyle,
    combineWords,
    escapeNonPrintableMapper,
    firstUpperWordStyle,
    intToHex,
    isAscii,
    isLetterOrUnderscore,
    isLetterOrUnderscoreOrDigit,
    isPrintable,
    legalizeCharacters,
    splitIntoWords,
    utf32ConcatMap,
} from "../../support/Strings.js";

import { keywords } from "./constants.js";

const isStartCharacter = (codePoint: number): boolean =>
    isAscii(codePoint) && isLetterOrUnderscore(codePoint);

const legalizeName = legalizeCharacters(
    (codePoint) => isAscii(codePoint) && isLetterOrUnderscoreOrDigit(codePoint),
);

function zigNameStyle(original: string, isSnakeCase: boolean): string {
    const wordStyle = isSnakeCase ? allLowerWordStyle : firstUpperWordStyle;
    return combineWords(
        splitIntoWords(original),
        legalizeName,
        wordStyle,
        wordStyle,
        wordStyle,
        wordStyle,
        isSnakeCase ? "_" : "",
        isStartCharacter,
    );
}

export const typeNamer = funPrefixNamer("types", (original) =>
    zigNameStyle(original, false),
);

export const unionMemberNamer = funPrefixNamer("members", (original) =>
    zigNameStyle(original, true),
);

/**
 * Names of struct fields and enum tags are the names in the JSON, which is
 * what `std.json` expects. Zig allows any name in quotes, unless it's empty,
 * or has null characters or unpaired surrogates.
 */
export const jsonNamer = funPrefixNamer("json", (original) =>
    original === "" ? "empty" : original.replace(/\0|\p{Surrogate}/gu, "_"),
);

export const zigStringEscape = utf32ConcatMap(
    escapeNonPrintableMapper(
        isPrintable,
        // `zig fmt` wants the short form for ASCII.
        (codePoint) =>
            isAscii(codePoint)
                ? `\\x${intToHex(codePoint, 2)}`
                : `\\u{${intToHex(codePoint, 4)}}`,
    ),
);

const keywordSet: ReadonlySet<string> = new Set(keywords);

/** Quote the name if necessary. */
export function zigIdentifier(name: string): string {
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !keywordSet.has(name)
        ? name
        : `@"${zigStringEscape(name)}"`;
}
