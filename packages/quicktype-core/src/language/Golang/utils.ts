import { funPrefixNamer } from "../../Naming.js";
import {
    allUpperWordStyle,
    combineWords,
    firstUpperWordStyle,
    isLetterOrUnderscore,
    isLetterOrUnderscoreOrDigit,
    legalizeCharacters,
    splitIntoWords,
} from "../../support/Strings.js";
import type { ClassProperty, Type, TypeKind } from "../../Type/index.js";

export const namingFunction = funPrefixNamer("namer", goNameStyle);

const legalizeName = legalizeCharacters(isLetterOrUnderscoreOrDigit);

function goNameStyle(original: string): string {
    const words = splitIntoWords(original);
    const name = combineWords(
        words,
        legalizeName,
        firstUpperWordStyle,
        firstUpperWordStyle,
        allUpperWordStyle,
        allUpperWordStyle,
        "",
        isLetterOrUnderscore,
    );
    // Go only exports names that start with an uppercase letter, and
    // `encoding/json` ignores fields that aren't exported.  Scripts without
    // uppercase letters, such as Thai or Chinese, need a prefix.
    return /^\p{Lu}/u.test(name) ? name : `X${name}`;
}

// Whether `encoding/json` accepts `name` in a struct tag.  If it doesn't, it
// silently uses the name of the field.  This must match `isValidTag` in
// https://go.dev/src/encoding/json/encode.go, except that a comma ends the name.
export function isValidJSONTagName(name: string): boolean {
    return /^[\p{L}\p{Nd}!#$%&()*+\-./:;<=>?@[\]^_{|}~ ]+$/u.test(name);
}

export const primitiveValueTypeKinds: TypeKind[] = [
    "integer",
    "double",
    "bool",
    "string",
];
export const compoundTypeKinds: TypeKind[] = ["array", "class", "map", "enum"];

export function isValueType(t: Type): boolean {
    const kind = t.kind;
    return (
        primitiveValueTypeKinds.includes(kind) ||
        kind === "class" ||
        kind === "enum" ||
        kind === "date-time"
    );
}

export function canOmitEmpty(
    cp: ClassProperty,
    omitEmptyOption: boolean,
): boolean {
    if (!cp.isOptional) return false;
    if (omitEmptyOption)
        return !["union", "null", "any"].includes(cp.type.kind);
    const t = cp.type;
    return !["union", "null", "any"].includes(t.kind);
}
