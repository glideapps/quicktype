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

const legalizeName = legalizeCharacters(
    (cp) => isAscii(cp) && isLetterOrUnderscoreOrDigit(cp),
);

function bloodStyle(original: string, isSnakeCase: boolean): string {
    const wordStyle = isSnakeCase ? allLowerWordStyle : firstUpperWordStyle;
    const combined = combineWords(
        splitIntoWords(original),
        legalizeName,
        wordStyle,
        wordStyle,
        wordStyle,
        wordStyle,
        isSnakeCase ? "_" : "",
        (cp) => isAscii(cp) && isLetterOrUnderscore(cp),
    );
    // `_` alone is the wildcard pattern.
    if (combined === "_") return "_underscore";
    // Identifiers can be at most 128 bytes long. Keep both ends, since the
    // namer makes names unique with prefixes and suffixes.
    if (combined.length > 128)
        return combined.slice(0, 96) + combined.slice(-32);
    return combined;
}

export const snakeNamingFunction = funPrefixNamer("snake", (original) =>
    bloodStyle(original, true),
);
export const pascalNamingFunction = funPrefixNamer("pascal", (original) =>
    bloodStyle(original, false),
);

const escapeCharacter = escapeNonPrintableMapper(
    isPrintable,
    (cp) => `\\u{${intToHex(cp, 4)}}`,
);
// `$` starts an interpolation, `$$` is a literal `$`.
export const stringEscape = utf32ConcatMap((cp) =>
    cp === 0x24 ? "$$" : escapeCharacter(cp),
);
