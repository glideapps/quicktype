// The words the Blood compiler refuses as a name.
export const keywords = [
    "assert",
    "break",
    "const",
    "continue",
    "else",
    "ensures",
    "enum",
    "fail",
    "false",
    "fn",
    "for",
    "if",
    "let",
    "loop",
    "match",
    "move",
    "mut",
    "namespace",
    "priv",
    "recur",
    "region",
    "requires",
    "return",
    "self",
    "Self",
    "struct",
    "test",
    "true",
    "try",
    "while",
] as const;

export const boxedTypeName = "Boxed";

// Names a generated type must not take, because the generated code or `@derive(std.Json)`
// uses them, or because the compiler reserves them.
export const reservedTypeNames = [
    "Box",
    boxedTypeName,
    "Copy",
    "Eq",
    "Map",
    "Option",
    "String",
    "Substring",
    "Vec",
] as const;
