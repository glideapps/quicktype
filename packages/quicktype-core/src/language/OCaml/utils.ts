import { type Namer, funPrefixNamer } from "../../Naming.js";
import {
    allLowerWordStyle,
    combineWords,
    escapeNonPrintableMapper,
    firstUpperWordStyle,
    intToHex,
    isAscii,
    isLetter,
    isLetterOrUnderscoreOrDigit,
    isPrintable,
    legalizeCharacters,
    splitIntoWords,
    utf32ConcatMap,
} from "../../support/Strings.js";

import { builtInTypes, keywords } from "./constants.js";

const legalizeName = legalizeCharacters(
    (cp) => isAscii(cp) && isLetterOrUnderscoreOrDigit(cp),
);

function snakeNamer(
    name: string,
    firstWordStyle: (s: string) => string,
    reservedNames: readonly string[],
): Namer {
    return funPrefixNamer(name, (original) => {
        const styled = combineWords(
            splitIntoWords(original),
            legalizeName,
            firstWordStyle,
            allLowerWordStyle,
            firstWordStyle,
            allLowerWordStyle,
            "_",
            isLetter,
        );
        // This is the convention in OCaml, for example `type_`.
        return reservedNames.includes(styled) ? `${styled}_` : styled;
    });
}

export const typeNamingFunction = snakeNamer("type", allLowerWordStyle, [
    ...keywords,
    ...builtInTypes,
]);
export const fieldNamingFunction = snakeNamer(
    "field",
    allLowerWordStyle,
    keywords,
);
export const constructorNamingFunction = snakeNamer(
    "constructor",
    firstUpperWordStyle,
    // The generated code uses it.
    ["Some"],
);

const escapeString = utf32ConcatMap(
    escapeNonPrintableMapper(
        isPrintable,
        (codePoint) => `\\u{${intToHex(codePoint, 4)}}`,
    ),
);

export function stringLiteral(s: string): string {
    return `"${escapeString(s)}"`;
}

/**
 * OCaml looks for nested comments and for strings inside of comments, and an
 * unterminated one is an error.
 */
export function escapeCommentLines(lines: readonly string[]): string[] {
    const text = lines.join("\n");
    const areQuotesBalanced =
        text.split('"').length % 2 === 1 && !/\\|'"/.test(text);
    return lines.map((line) => {
        const escaped = line
            .replace(/\(\*/g, "( *")
            .replace(/\*\)/g, "* )")
            // The start of a quoted string: `{|`, `{id|` or `{%id|`
            .replace(/\{(?=[^\s{}|]*\s*\|)/g, "{ ");
        return areQuotesBalanced ? escaped : escaped.replace(/"/g, "''");
    });
}
