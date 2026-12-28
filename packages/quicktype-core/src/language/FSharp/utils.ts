import unicode from "unicode-properties";

import { funPrefixNamer } from "../../Naming.js";
import {
    combineWords,
    firstUpperWordStyle,
    splitIntoWords,
    utf16LegalizeCharacters,
} from "../../support/Strings.js";

// Names can't start with an underscore, because union cases must not.
function isStartCharacter(utf16Unit: number): boolean {
    return unicode.isAlphabetic(utf16Unit);
}

function isPartCharacter(utf16Unit: number): boolean {
    return (
        isStartCharacter(utf16Unit) ||
        ["Nd", "Pc", "Mn", "Mc"].includes(unicode.getCategory(utf16Unit))
    );
}

const legalizeName = utf16LegalizeCharacters(isPartCharacter);

function fSharpNameStyle(original: string): string {
    return combineWords(
        splitIntoWords(original),
        legalizeName,
        firstUpperWordStyle,
        firstUpperWordStyle,
        firstUpperWordStyle,
        firstUpperWordStyle,
        "",
        isStartCharacter,
    );
}

export const namingFunction = funPrefixNamer("namer", fSharpNameStyle);
