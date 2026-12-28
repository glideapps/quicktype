import { funPrefixNamer } from "../../Naming.js";
import {
    allLowerWordStyle,
    allUpperWordStyle,
    combineWords,
    firstUpperWordStyle,
    isAscii,
    isLetter,
    isLetterOrDigit,
    legalizeCharacters,
    splitIntoWords,
} from "../../support/Strings.js";

const legalizeName = legalizeCharacters(
    (cp) => isAscii(cp) && isLetterOrDigit(cp),
);

function protobufStyle(
    original: string,
    wordStyle: (word: string) => string,
    separator: string,
    canStartWithDigit = false,
): string {
    return combineWords(
        splitIntoWords(original),
        legalizeName,
        wordStyle,
        wordStyle,
        wordStyle,
        wordStyle,
        separator,
        (cp) => isAscii(cp) && (canStartWithDigit || isLetter(cp)),
    );
}

const fieldStyle = (original: string): string =>
    protobufStyle(original, allLowerWordStyle, "_");

export const typeNamingFunction = funPrefixNamer("type", (original) =>
    protobufStyle(original, firstUpperWordStyle, ""),
);
export const fieldNamingFunction = funPrefixNamer("field", fieldStyle);
export const enumValueNamingFunction = funPrefixNamer(
    "enum-value",
    (original) => protobufStyle(original, allUpperWordStyle, "_"),
);

/** The name that protoc gives a field in JSON if there is no `json_name`. */
export function defaultJsonName(fieldName: string): string {
    return fieldName.replace(/_+(.?)/g, (_, c: string) => c.toUpperCase());
}

/** protoc reserves this syntax for extensions, and doesn't allow NUL. */
export function isValidJsonName(jsonName: string): boolean {
    const isExtension = jsonName.startsWith("[") && jsonName.endsWith("]");
    return !isExtension && !jsonName.includes("\0");
}

/**
 * protoc rejects names that become the same once it turns them into camel
 * case, such as `foo_1` and `foo1`, even if they have different `json_name`s.
 * We can't leave it to the namer to avoid that, so this makes the names unique.
 */
function uniqueNames(
    originals: Iterable<string>,
    style: (original: string) => string,
    forbidden: readonly string[] = [],
): ReadonlyMap<string, string> {
    const camelCase = (name: string): string =>
        defaultJsonName(name.toLowerCase());
    const used = new Set(forbidden.map(camelCase));
    const names = new Map<string, string>();
    const add = (original: string): void => {
        const base = style(original);
        let name = base;
        for (let i = 2; used.has(camelCase(name)); i++) {
            name = `${base}_${i}`;
        }

        used.add(camelCase(name));
        names.set(original, name);
    };

    // The `json_name` of a field can't be the name of another field, so names
    // that we don't have to change go first.
    const all = Array.from(originals);
    const isUnchanged = (original: string): boolean =>
        style(original) === original;
    all.filter((o) => isUnchanged(o)).forEach(add);
    all.filter((o) => !isUnchanged(o)).forEach(add);
    return names;
}

export function uniqueFieldNames(
    originals: Iterable<string>,
    forbidden: readonly string[] = [],
): ReadonlyMap<string, string> {
    return uniqueNames(originals, fieldStyle, forbidden);
}

export const unspecifiedCase = "UNSPECIFIED";

/** Names for the cases of an enum, without the name of the enum. */
export function uniqueEnumCaseNames(
    cases: Iterable<string>,
): ReadonlyMap<string, string> {
    return uniqueNames(
        cases,
        (original) => protobufStyle(original, allUpperWordStyle, "_", true),
        [unspecifiedCase],
    );
}
