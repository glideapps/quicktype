import unicode from "unicode-properties";

import {
    allLowerWordStyle,
    allUpperWordStyle,
    combineWords,
    escapeNonPrintableMapper,
    firstUpperWordStyle,
    intToHex,
    isAscii,
    isLetter,
    isLetterOrUnderscore,
    isPrintable,
    legalizeCharacters,
    splitIntoWords,
    utf32ConcatMap,
} from "../../support/Strings.js";
import { defined } from "../../support/Support.js";

function unicodeEscape(codePoint: number): string {
    return `\\u{${intToHex(codePoint, 0)}}`;
}

export function capitalizeFirstLetter(str: string): string {
    return str.charAt(0).toUpperCase() + str.slice(1);
}

export const stringEscape = utf32ConcatMap(
    escapeNonPrintableMapper(
        (codePoint) => isPrintable(codePoint) && codePoint !== 0x23,
        unicodeEscape,
    ),
);

const isStartCharacter = isLetterOrUnderscore;

function isPartCharacter(utf16Unit: number): boolean {
    const category: string = unicode.getCategory(utf16Unit);
    return (
        ["Nd", "Pc", "Mn", "Mc"].includes(category) ||
        isStartCharacter(utf16Unit)
    );
}

const legalizeName = legalizeCharacters(isPartCharacter);

// Elixir rejects names that mix scripts, except for these combinations.
// See https://hexdocs.pm/elixir/unicode-syntax.html
const mixableScripts = [
    ["Latin", "Han", "Hiragana", "Katakana"],
    ["Latin", "Han", "Hangul"],
    ["Latin", "Han", "Bopomofo"],
];

function isMixedScript(name: string): boolean {
    const scripts = new Set(
        Array.from(name, (c) => unicode.getScript(defined(c.codePointAt(0)))),
    );
    scripts.delete("Common");
    scripts.delete("Inherited");
    return (
        scripts.size > 1 &&
        !mixableScripts.some((mixable) =>
            Array.from(scripts).every((script) => mixable.includes(script)),
        )
    );
}

const escapeNonASCII = utf32ConcatMap((codePoint) =>
    isAscii(codePoint)
        ? String.fromCodePoint(codePoint)
        : `u${intToHex(codePoint, 4)}`,
);

function avoidMixedScript(name: string): string {
    return isMixedScript(name) ? escapeNonASCII(name) : name;
}

/**
 * The part of a helper function's name that comes after `decode_` or
 * `encode_`. Those are Latin, so names in most other scripts can't follow them.
 */
export function helperNameStyle(name: string): string {
    return isMixedScript(`decode_${name}`) ? escapeNonASCII(name) : name;
}

export function simpleNameStyle(original: string, uppercase: boolean): string {
    if (/^[0-9]+$/.test(original)) {
        original = `${original}N`;
    }

    const words = splitIntoWords(original);
    return avoidMixedScript(
        combineWords(
            words,
            legalizeName,
            uppercase ? firstUpperWordStyle : allLowerWordStyle,
            uppercase ? firstUpperWordStyle : allLowerWordStyle,
            allUpperWordStyle,
            allUpperWordStyle,
            "",
            isStartCharacter,
        ),
    );
}

// Elixir only takes ASCII names for modules.
const legalizeModuleName = legalizeCharacters(
    (codePoint) => isAscii(codePoint) && isPartCharacter(codePoint),
);

export function moduleNameStyle(original: string): string {
    if (/^[0-9]+$/.test(original)) {
        original = `${original}N`;
    }

    return combineWords(
        splitIntoWords(original),
        legalizeModuleName,
        firstUpperWordStyle,
        firstUpperWordStyle,
        allUpperWordStyle,
        allUpperWordStyle,
        "",
        isLetter,
    );
}

export function memberNameStyle(original: string): string {
    const words = splitIntoWords(original);
    return avoidMixedScript(
        combineWords(
            words,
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
