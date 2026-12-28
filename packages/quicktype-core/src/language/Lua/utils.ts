import {
    allUpperWordStyle,
    combineWords,
    escapeNonPrintableMapper,
    firstUpperWordStyle,
    isAscii,
    isLetter,
    isLetterOrUnderscoreOrDigit,
    isPrintable,
    legalizeCharacters,
    splitIntoWords,
    utf32ConcatMap,
} from "../../support/Strings.js";

import { keywords, visibilities } from "./constants.js";

/** The name of a type. Function names contain it, so it has to be ASCII. */
export function typeNameStyle(original: string): string {
    return combineWords(
        splitIntoWords(original),
        legalizeCharacters((c) => isAscii(c) && isLetterOrUnderscoreOrDigit(c)),
        firstUpperWordStyle,
        firstUpperWordStyle,
        allUpperWordStyle,
        allUpperWordStyle,
        "",
        (c) => isAscii(c) && isLetter(c),
    );
}

// Lua 5.1 only has escapes for bytes, so other characters are escaped as the
// bytes of their UTF-8 encoding.
function escapeBytes(codePoint: number): string {
    return Array.from(
        new TextEncoder().encode(String.fromCodePoint(codePoint)),
        (byte) => `\\${byte.toString().padStart(3, "0")}`,
    ).join("");
}

const stringEscape = utf32ConcatMap(
    escapeNonPrintableMapper(isPrintable, escapeBytes),
);

export function stringLiteral(s: string): string {
    return `"${stringEscape(s)}"`;
}

const forbiddenKeys: ReadonlySet<string> = new Set(keywords);
const forbiddenFields: ReadonlySet<string> = new Set([
    ...keywords,
    ...visibilities,
]);

function key(name: string, forbidden: ReadonlySet<string>): string {
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !forbidden.has(name)
        ? name
        : `[${stringLiteral(name)}]`;
}

/** The property as a key in a table constructor. */
export function tableKey(name: string): string {
    return key(name, forbiddenKeys);
}

/** The property in a `---@field` annotation. */
export function fieldName(name: string): string {
    return key(name, forbiddenFields);
}
