import unicode from "unicode-properties";

import {
    allLowerWordStyle,
    allUpperWordStyle,
    combineWords,
    escapeNonPrintableMapper,
    firstUpperWordStyle,
    isPrintable,
    legalizeCharacters,
    splitIntoWords,
    standardUnicodeHexEscape,
    utf32ConcatMap,
} from "../../support/Strings.js";

const dollar = 0x24;

// `$` starts an interpolation.
export const stringEscape = utf32ConcatMap(
    escapeNonPrintableMapper(
        (codePoint) => isPrintable(codePoint) && codePoint !== dollar,
        (codePoint) =>
            codePoint === dollar ? "\\$" : standardUnicodeHexEscape(codePoint),
    ),
);

/** Escapes a line of a string in triple quotes. */
export function docstringEscape(line: string): string {
    return line.replace(/[\\$]/g, (c) => `\\${c}`).replace(/"""/g, '\\"\\"\\"');
}

function isStartCharacter(codePoint: number): boolean {
    return ["Lu", "Ll", "Lt", "Lm", "Lo", "Nl"].includes(
        unicode.getCategory(codePoint),
    );
}

function isPartCharacter(codePoint: number): boolean {
    return (
        isStartCharacter(codePoint) ||
        ["Nd", "Pc", "Mn", "Mc"].includes(unicode.getCategory(codePoint))
    );
}

export const legalizeName = legalizeCharacters(isPartCharacter);

/**
 * Julia treats names as equal if they have the same normal form, and has two
 * more characters that are the same as Greek letters.
 */
function normalize(name: string): string {
    return name
        .normalize("NFC")
        .replace(/\u025B/g, "\u03B5")
        .replace(/\u00B5/g, "\u03BC");
}

/** The name of a type or of an enum case. */
export function typeNameStyle(original: string): string {
    return normalize(
        combineWords(
            splitIntoWords(normalize(original)),
            legalizeName,
            firstUpperWordStyle,
            firstUpperWordStyle,
            allUpperWordStyle,
            allUpperWordStyle,
            "",
            isStartCharacter,
        ),
    );
}

export function propertyNameStyle(original: string): string {
    return normalize(
        combineWords(
            splitIntoWords(normalize(original)),
            legalizeName,
            allLowerWordStyle,
            allLowerWordStyle,
            allLowerWordStyle,
            allLowerWordStyle,
            "_",
            isStartCharacter,
        ),
    );
}
