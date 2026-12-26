import { funPrefixNamer } from "../../Naming.js";
import {
    allLowerWordStyle,
    allUpperWordStyle,
    combineWords,
    firstUpperWordStyle,
    isAscii,
    isLetter,
    isLetterOrUnderscore,
    isLetterOrUnderscoreOrDigit,
    legalizeCharacters,
    splitIntoWords,
} from "../../support/Strings.js";

const legalizeName = legalizeCharacters(
    (cp) => isAscii(cp) && isLetterOrUnderscoreOrDigit(cp),
);

function haskellNameStyle(original: string, upper: boolean): string {
    const words = splitIntoWords(original);
    return combineWords(
        words,
        legalizeName,
        upper ? firstUpperWordStyle : allLowerWordStyle,
        firstUpperWordStyle,
        upper ? allUpperWordStyle : allLowerWordStyle,
        allUpperWordStyle,
        "",
        // Names of types and constructors can't start with an underscore.
        upper ? isLetter : isLetterOrUnderscore,
    );
}

export const upperNamingFunction = funPrefixNamer("upper", (n) =>
    haskellNameStyle(n, true),
);
export const lowerNamingFunction = funPrefixNamer("lower", (n) =>
    haskellNameStyle(n, false),
);
