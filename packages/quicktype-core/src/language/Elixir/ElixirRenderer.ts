import { modifySource } from "../../Source.js";
import {
    ConvenienceRenderer,
    type ForbiddenWordsInfo,
} from "../../ConvenienceRenderer.js";
import {
    minMaxItemsForType,
    minMaxLengthForType,
    minMaxValueForType,
    patternForType,
} from "../../attributes/Constraints.js";
import { type Name, Namer } from "../../Naming.js";
import type { RenderContext } from "../../Renderer.js";
import { snakeCase } from "../../support/Strings.js";
import type { OptionValues } from "../../RendererOptions/index.js";
import type { Sourcelike } from "../../Source.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import {
    matchType,
    nullableFromUnion as nullableMemberFromUnion,
} from "../../Type/TypeUtils.js";
import {
    ArrayType,
    ClassType,
    EnumType,
    MapType,
    type Type,
    UnionType,
    discriminatedUnionForType,
} from "../../Type/index.js";

import { forbiddenModuleNames, reservedWords } from "./constants.js";
import type { elixirOptions } from "./language.js";
import {
    capitalizeFirstLetter,
    helperNameStyle,
    memberNameStyle,
    moduleNameStyle,
    simpleNameStyle,
    stringEscape,
} from "./utils.js";

/**
 * The members of a union, including those of a union in it, because we match
 * all of them in the same function.
 */
function unionMembers(u: UnionType): Type[] {
    return Array.from(u.getChildren()).flatMap((t) =>
        t instanceof UnionType ? unionMembers(t) : [t],
    );
}

function nullableFromUnion(u: UnionType): Type | null {
    const nullable = nullableMemberFromUnion(u);
    return nullable instanceof UnionType ? null : nullable;
}

export class ElixirRenderer extends ConvenienceRenderer {
    private readonly _definedClasses = new Set<ClassType>();

    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<typeof elixirOptions>,
    ) {
        super(targetLanguage, renderContext);
    }

    protected get commentLineStart(): string {
        return "# ";
    }

    protected get needsTypeDeclarationBeforeUse(): boolean {
        return true;
    }

    protected canBeForwardDeclared(t: Type): boolean {
        return t.kind === "class";
    }

    protected forbiddenNamesForGlobalNamespace(): string[] {
        return [
            ...forbiddenModuleNames,
            ...reservedWords.map((word) => capitalizeFirstLetter(word)),
        ];
    }

    protected forbiddenForObjectProperties(
        _c: ClassType,
        _classNamed: Name,
    ): ForbiddenWordsInfo {
        return {
            names: reservedWords as unknown as string[],
            includeGlobalForbidden: true,
        };
    }

    protected makeNamedTypeNamer(): Namer {
        return new Namer("types", moduleNameStyle, []);
    }

    protected namerForObjectProperty(): Namer {
        return new Namer("properties", memberNameStyle, []);
    }

    protected makeUnionMemberNamer(): Namer {
        return new Namer("properties", memberNameStyle, []);
    }

    protected makeEnumCaseNamer(): Namer {
        return new Namer("enum-cases", (n) => simpleNameStyle(n, true), []);
    }

    private nameForNamedTypeWithNamespace(t: Type): Sourcelike {
        if (this._options.namespace) {
            return [this._options.namespace, ".", this.nameForNamedType(t)];
        }

        return [this.nameForNamedType(t)];
    }

    private nameWithNamespace(n: Name): Sourcelike {
        if (this._options.namespace) {
            return [this._options.namespace, ".", n];
        }

        return [n];
    }

    private elixirType(t: Type, isOptional = false): Sourcelike {
        const optional = isOptional ? " | nil" : "";
        return matchType<Sourcelike>(
            t,
            (_anyType) => ["any()", optional],
            (_nullType) => ["nil"],
            (_boolType) => ["boolean()", optional],
            (_integerType) => ["integer()", optional],
            (_doubleType) => ["float()", optional],
            (_stringType) => ["String.t()", optional],
            (arrayType) => [
                "[",
                this.elixirType(arrayType.items),
                "]",
                optional,
            ],
            (classType) => [
                this.nameForNamedTypeWithNamespace(classType),
                ".t()",
                optional,
            ],
            (mapType) => [
                "%{String.t() => ",
                this.elixirType(mapType.values),
                "}",
                optional,
            ],
            (enumType) => [
                this.nameForNamedTypeWithNamespace(enumType),
                ".t()",
                optional,
            ],
            (unionType) => {
                const children = unionMembers(unionType).map((ut) =>
                    this.elixirType(ut),
                );
                return [
                    children.flatMap((element, index) =>
                        index === children.length - 1
                            ? element
                            : [element, " | "],
                    ),
                    optional,
                ];
            },
        );
    }

    /** The values that tell a class apart from others, by property name. */
    private discriminatorsOfClass(c: ClassType): ReadonlyMap<string, string> {
        const discriminators = new Map<string, string>();
        for (const u of this.typeGraph.allTypesUnordered()) {
            const discriminated = discriminatedUnionForType(u);
            const value = discriminated?.values.get(c);
            if (discriminated !== undefined && value !== undefined) {
                discriminators.set(discriminated.property, value);
            }
        }

        return discriminators;
    }

    private patternMatchClauseDecode(
        t: Type,
        attributeName: Sourcelike,
        suffix = "",
    ): Sourcelike {
        const [minValue, maxValue] = minMaxValueForType(t) ?? [];
        const rangeGuard = [
            minValue === undefined ? "" : ` and value >= ${minValue}`,
            maxValue === undefined ? "" : ` and value <= ${maxValue}`,
        ].join("");
        const itemsGuard = (type: Type): string => {
            const [min, max] = minMaxItemsForType(type) ?? [];
            return [
                min === undefined ? "" : ` and length(value) >= ${min}`,
                max === undefined ? "" : ` and length(value) <= ${max}`,
            ].join("");
        };
        const pattern = patternForType(t);
        const [minLength, maxLength] = minMaxLengthForType(t) ?? [];
        const length = "length(String.codepoints(value))";
        const constraints: string[] = [];
        if (minLength !== undefined) {
            constraints.push(`${length} >= ${minLength}`);
        }
        if (maxLength !== undefined) {
            constraints.push(`${length} <= ${maxLength}`);
        }
        if (pattern !== undefined) {
            constraints.push(
                `Regex.match?(Regex.compile!("${stringEscape(pattern)}"), value)`,
            );
        }
        return matchType<Sourcelike>(
            t,
            (_anyType) => [],
            (_nullType) => [
                "def decode_",
                attributeName,
                suffix,
                "(value) when is_nil(value), do: value",
            ],
            (_boolType) => [
                "def decode_",
                attributeName,
                suffix,
                "(value) when is_boolean(value), do: value",
            ],
            (_integerType) => [
                "def decode_",
                attributeName,
                suffix,
                `(value) when is_integer(value)${rangeGuard}, do: value`,
            ],
            (_doubleType) => [
                "def decode_",
                attributeName,
                suffix,
                `(value) when is_float(value)${rangeGuard}, do: value\n`,
                "def decode_",
                attributeName,
                suffix,
                `(value) when is_integer(value)${rangeGuard}, do: value`,
            ],
            (_stringType) => [
                "def decode_",
                attributeName,
                suffix,
                minLength === undefined &&
                maxLength === undefined &&
                pattern === undefined
                    ? "(value) when is_binary(value), do: value"
                    : `(value) when is_binary(value) do\n  if ${constraints.join(" and ")}, do: value, else: raise(ArgumentError)\nend`,
            ],
            (arrayType) => [
                "def decode_",
                attributeName,
                suffix,
                `(value) when is_list(value)${itemsGuard(arrayType)}, do: value`,
            ],
            (classType) => {
                const discriminators = this.discriminatorsOfClass(classType);
                const requiredAttributeArgs: Sourcelike[] = [];
                this.forEachClassProperty(
                    classType,
                    "none",
                    (_name, jsonName, p) => {
                        if (!p.isOptional) {
                            const value = discriminators.get(jsonName);
                            requiredAttributeArgs.push([
                                '"',
                                stringEscape(jsonName),
                                '" => ',
                                value === undefined
                                    ? "_"
                                    : `"${stringEscape(value)}"`,
                                ",",
                            ]);
                        }
                    },
                );
                return [
                    "def decode_",
                    attributeName,
                    suffix,
                    "(%{",
                    requiredAttributeArgs,
                    "} = value), do: ",
                    this.nameForNamedTypeWithNamespace(classType),
                    ".from_map(value)",
                ];
            },
            (_mapType) => [
                "def decode_",
                attributeName,
                suffix,
                "(value) when is_map(value), do: value",
            ],
            (enumType) => [
                "def decode_",
                attributeName,
                suffix,
                "(value) when is_binary(value)",
                ", do: ",
                this.nameForNamedTypeWithNamespace(enumType),
                ".decode(value)",
            ],
            (_unionType) => [],
        );
    }

    private patternMatchClauseEncode(
        t: Type,
        attributeName: Sourcelike,
        suffix = "",
    ): Sourcelike {
        return matchType<Sourcelike>(
            t,
            (_anyType) => [],
            (_nullType) => [
                "def encode_",
                attributeName,
                suffix,
                "(value) when is_nil(value), do: value",
            ],
            (_boolType) => [
                "def encode_",
                attributeName,
                suffix,
                "(value) when is_boolean(value), do: value",
            ],
            (_integerType) => [
                "def encode_",
                attributeName,
                suffix,
                "(value) when is_integer(value), do: value",
            ],
            (_doubleType) => [
                "def encode_",
                attributeName,
                suffix,
                "(value) when is_float(value), do: value\n",
                "def encode_",
                attributeName,
                suffix,
                "(value) when is_integer(value), do: value",
            ],
            (_stringType) => [
                "def encode_",
                attributeName,
                suffix,
                "(value) when is_binary(value), do: value",
            ],
            (_arrayType) => [
                "def encode_",
                attributeName,
                suffix,
                "(value) when is_list(value), do: value",
            ],
            (classType) => {
                const requiredAttributeArgs: Sourcelike[] = [];
                this.forEachClassProperty(
                    classType,
                    "none",
                    (_name, jsonName, p) => {
                        if (!p.isOptional) {
                            requiredAttributeArgs.push([
                                '"',
                                stringEscape(jsonName),
                                '" => _,',
                            ]);
                        }
                    },
                );
                return [
                    "def encode_",
                    attributeName,
                    suffix,
                    "(",
                    this._definedClasses.has(classType)
                        ? [
                              "%",
                              this.nameForNamedTypeWithNamespace(classType),
                              "{}",
                          ]
                        : [
                              "%{__struct__: ",
                              this.nameForNamedTypeWithNamespace(classType),
                              "}",
                          ],
                    " = value), do: ",
                    this.nameForNamedTypeWithNamespace(classType),
                    ".to_map(value)",
                ];
            },
            (_mapType) => [
                "def encode_",
                attributeName,
                suffix,
                "(value) when is_map(value), do: value",
            ],
            (enumType) => [
                "def encode_",
                attributeName,
                suffix,
                "(value) when is_atom(value)",
                ", do: ",
                this.nameForNamedTypeWithNamespace(enumType),
                ".encode(value)",
            ],
            (_unionType) => [],
        );
    }

    private sortAndFilterPatternMatchTypes(types: Type[]): Type[] {
        return types
            .filter((type) => !(type instanceof UnionType))
            .sort((a, b) => {
                if (a instanceof ClassType && !(b instanceof ClassType)) {
                    return -1;
                }
                if (b instanceof ClassType && !(a instanceof ClassType)) {
                    return 1;
                }
                if (a.kind === "bool" && b.kind !== "bool") {
                    return -1;
                }
                if (b.kind === "bool" && a.kind !== "bool") {
                    return 1;
                }
                if (a instanceof EnumType && !(b instanceof EnumType)) {
                    return -1;
                }
                if (b instanceof EnumType && !(a instanceof EnumType)) {
                    return 1;
                }
                if (a.isPrimitive() && !b.isPrimitive()) {
                    return -1;
                }
                if (b.isPrimitive() && !a.isPrimitive()) {
                    return 1;
                }

                return 0;
            });
    }

    protected emitPatternMatches(
        types: Type[],
        name: Sourcelike,
        parentName: Sourcelike,
        suffix = "",
        optional = false,
        _force = false,
    ): void {
        this.ensureBlankLine();

        const helperName = modifySource(helperNameStyle, name);
        let typesToMatch = this.sortAndFilterPatternMatchTypes(types);
        if (typesToMatch.length === 0) {
            return;
        }

        if (typesToMatch.find((type) => type.kind === "double")) {
            typesToMatch = typesToMatch.filter(
                (type) => type.kind !== "integer",
            );
        }

        typesToMatch.forEach((type) => {
            this.emitLine(
                this.patternMatchClauseDecode(type, helperName, suffix),
            );
        });

        if (optional && !typesToMatch.find((type) => type.kind === "null")) {
            this.emitLine(
                "def decode_",
                helperName,
                suffix,
                "(value) when is_nil(value), do: value",
            );
        }

        this.emitLine(
            "def decode_",
            helperName,
            suffix,
            '(_), do: {:error, "Unexpected type when decoding ',
            parentName,
            ".",
            name,
            '"}',
        );

        this.ensureBlankLine();

        if (optional && !typesToMatch.find((type) => type.kind === "null")) {
            this.emitLine(
                "def encode_",
                helperName,
                suffix,
                "(value) when is_nil(value), do: value",
            );
        }

        // Enum cases are atoms, but so are `nil`, `true` and `false`, so the
        // clause for an enum has to come after the ones for those.
        const isEnum = (t: Type): boolean => t instanceof EnumType;
        for (const type of [
            ...typesToMatch.filter((t) => !isEnum(t)),
            ...typesToMatch.filter(isEnum),
        ]) {
            this.emitLine(
                this.patternMatchClauseEncode(type, helperName, suffix),
            );
        }

        this.emitLine(
            "def encode_",
            helperName,
            suffix,
            '(_), do: {:error, "Unexpected type when encoding ',
            parentName,
            ".",
            name,
            '"}',
        );

        this.ensureBlankLine();
    }

    private nameOfTransformFunction(
        t: Type,
        name: Name | Sourcelike,
        encode = false,
        prefix = "",
    ): Sourcelike {
        let mode = "decode";
        if (encode) {
            mode = "encode";
        }

        const helperName = modifySource(helperNameStyle, name);

        return matchType<Sourcelike>(
            t,
            (_anyType) => [],
            (_nullType) => [`${mode}_`, helperName, prefix],
            (_boolType) => [`${mode}_`, helperName, prefix],
            (_integerType) => [`${mode}_`, helperName, prefix],
            (_doubleType) => [`${mode}_`, helperName, prefix],
            (_stringType) => [`${mode}_`, helperName, prefix],
            (arrayType) => [
                "(fn value -> Enum.map(value, &",
                this.nameOfTransformFunction(arrayType.items, name, encode),
                "/1) end).",
            ],
            (classType) => [
                this.nameForNamedTypeWithNamespace(classType),
                `.${encode ? "to" : "from"}_map`,
            ],
            (_mapType) => [],
            (enumType) => {
                return [
                    this.nameForNamedTypeWithNamespace(enumType),
                    `.${mode}`,
                ];
            },
            (_unionType) => {
                return [`${mode}_`, helperName, prefix];
            },
        );
    }

    private fromDynamic(
        t: Type,
        // Already escaped for use in a double-quoted string literal.
        jsonName: string,
        name: Name,
        optional = false,
        allowNull = true,
    ): Sourcelike {
        const primitive = ['m["', jsonName, '"]'];
        const helperName = modifySource(helperNameStyle, name);
        const checked = ["decode_", helperName, "(", primitive, ")"];
        const optionalChecked = allowNull
            ? [primitive, " && ", checked]
            : ['(if Map.has_key?(m, "', jsonName, '"), do: ', checked, ")"];

        return matchType<Sourcelike>(
            t,
            (_anyType) => primitive,
            (_nullType) => (optional ? primitive : checked),
            (_boolType) => (optional ? primitive : checked),
            (_integerType) => (optional ? optionalChecked : checked),
            (_doubleType) => (optional ? optionalChecked : checked),
            (_stringType) => (optional ? optionalChecked : checked),
            (arrayType) => {
                const arrayElement = arrayType.items;
                // There is no function to check a nullable array.
                const optionalArray = allowNull ? primitive : optionalChecked;
                const unconverted = optional ? optionalArray : checked;
                if (arrayElement instanceof ArrayType) {
                    return unconverted;
                }
                if (arrayElement.isPrimitive()) {
                    return unconverted;
                }
                if (arrayElement instanceof MapType) {
                    return unconverted;
                }

                if (optional) {
                    return [
                        "m",
                        '["',
                        jsonName,
                        '"] && Enum.map(m["',
                        jsonName,
                        '"], &',
                        this.nameOfTransformFunction(
                            arrayElement,
                            name,
                            false,
                            "_element",
                        ),
                        "/1)",
                    ];
                }

                return [
                    'Enum.map(m["',
                    jsonName,
                    '"], &',
                    this.nameOfTransformFunction(
                        arrayElement,
                        name,
                        false,
                        "_element",
                    ),
                    "/1)",
                ];
            },
            (classType) => [
                optional ? [primitive, " && "] : "",
                this.nameForNamedTypeWithNamespace(classType),
                ".from_map(",
                primitive,
                ")",
            ],
            (mapType) => {
                if (mapType.values.kind === "any") {
                    return [primitive];
                }

                if (mapType.values.kind === "union") {
                    return [
                        optional ? [primitive, " && "] : "",
                        'm["',
                        jsonName,
                        '"]\n|> Map.new(fn {key, value} -> {key, ',
                        this.nameOfTransformFunction(
                            mapType.values,
                            name,
                            false,
                        ),
                        "_value(value)} end)",
                    ];
                }
                if (
                    mapType.values instanceof EnumType ||
                    mapType.values instanceof ClassType ||
                    (mapType.values instanceof ArrayType &&
                        mapType.values.items instanceof ClassType) ||
                    (mapType.values.isPrimitive() && !optional)
                ) {
                    return [
                        optional ? [primitive, " && "] : "",
                        'm["',
                        jsonName,
                        '"]\n|> Map.new(fn {key, value} -> {key, ',
                        this.nameOfTransformFunction(
                            mapType.values,
                            name,
                            false,
                            "_value",
                        ),
                        "(value)} end)",
                    ];
                }

                return [primitive];
            },
            (enumType) => {
                return [
                    optional ? [primitive, " && "] : "",
                    this.nameOfTransformFunction(enumType, name),
                    "(",
                    primitive,
                    ")",
                ];
            },
            (unionType) => {
                const unionTypes = unionMembers(unionType);
                const unionPrimitiveTypes = unionTypes.filter((type) =>
                    type.isPrimitive(),
                );
                if (unionTypes.length === unionPrimitiveTypes.length) {
                    return optional
                        ? ['m["', jsonName, '"]']
                        : ['Map.fetch!(m, "', jsonName, '")'];
                }

                const nullable = nullableFromUnion(unionType);

                if (nullable !== null) {
                    if (nullable instanceof ClassType) {
                        return this.fromDynamic(nullable, jsonName, name, true);
                    }

                    const nullableTypes = [...nullable.getChildren()];
                    if (nullableTypes.length < 2) {
                        return this.fromDynamic(nullable, jsonName, name, true);
                    }

                    return [
                        'm["',
                        jsonName,
                        '"] && decode_',
                        helperName,
                        '(m["',
                        jsonName,
                        '"])',
                    ];
                }

                return ["decode_", helperName, '(m["', jsonName, '"])'];
            },
        );
    }

    private toDynamic(t: Type, e: Sourcelike, optional = false): Sourcelike {
        const expression = ["struct.", e];
        const helperName = modifySource(helperNameStyle, e);
        return matchType<Sourcelike>(
            t,
            (_anyType) => expression,
            (_nullType) => expression,
            (_boolType) => expression,
            (_integerType) => expression,
            (_doubleType) => expression,
            (_stringType) => expression,
            (arrayType) => {
                const arrayElement = arrayType.items;
                if (arrayElement instanceof ArrayType) {
                    return expression;
                }

                if (arrayElement.isPrimitive()) {
                    return expression;
                }
                if (arrayElement instanceof MapType) {
                    return expression;
                }

                if (arrayElement.kind === "array") {
                    return expression;
                }

                if (optional) {
                    return [
                        "struct.",
                        e,
                        " && Enum.map(struct.",
                        e,
                        ", &",
                        this.nameOfTransformFunction(
                            arrayElement,
                            e,
                            true,
                            "_element",
                        ),
                        "/1)",
                    ];
                }

                return [
                    "struct.",
                    e,
                    " && Enum.map(struct.",
                    e,
                    ", &",
                    this.nameOfTransformFunction(
                        arrayElement,
                        e,
                        true,
                        "_element",
                    ),
                    "/1)",
                ];
            },
            (classType) => [
                optional ? ["struct.", e, " && "] : "",
                this.nameForNamedTypeWithNamespace(classType),
                ".to_map(",
                "struct.",
                e,
                ")",
            ],
            (mapType) => {
                if (
                    mapType.values.kind === "any" ||
                    mapType.values.isPrimitive()
                ) {
                    return [expression];
                }

                if (mapType.values.kind === "union") {
                    return [
                        optional ? ["struct.", e, " && "] : "",
                        "struct.",
                        e,
                        "\n|> Map.new(fn {key, value} -> {key, ",
                        this.nameOfTransformFunction(mapType.values, e, true),
                        "_value(value)} end)",
                    ];
                }
                if (
                    mapType.values instanceof EnumType ||
                    mapType.values instanceof ClassType ||
                    (mapType.values instanceof ArrayType &&
                        mapType.values.items instanceof ClassType)
                ) {
                    return [
                        optional ? ["struct.", e, " && "] : "",
                        "struct.",
                        e,
                        "\n|> Map.new(fn {key, value} -> {key, ",
                        this.nameOfTransformFunction(mapType.values, e, true),
                        "(value)} end)",
                    ];
                }

                return [expression];
            },
            (enumType) => {
                return [
                    optional ? ["struct.", e, " && "] : "",
                    this.nameForNamedTypeWithNamespace(enumType),
                    ".encode(struct.",
                    e,
                    ")",
                ];
            },
            (unionType) => {
                const unionTypes = unionMembers(unionType);
                const unionPrimitiveTypes = unionTypes.filter((type) =>
                    type.isPrimitive(),
                );
                if (unionTypes.length === unionPrimitiveTypes.length) {
                    return ["struct.", e];
                }

                const nullable = nullableFromUnion(unionType);
                if (nullable !== null) {
                    if (nullable instanceof ClassType) {
                        return this.toDynamic(nullable, e, true);
                    }

                    const nullableTypes = [...nullable.getChildren()];
                    if (nullableTypes.length < 2) {
                        return this.toDynamic(nullable, e, true);
                    }

                    return [
                        "struct.",
                        e,
                        " && encode_",
                        helperName,
                        "(struct.",
                        e,
                        ")",
                    ];
                }

                return ["encode_", helperName, "(struct.", e, ")"];
            },
        );
    }

    protected emitBlock(source: Sourcelike, emit: () => void): void {
        this.emitLine(source);
        this.indent(emit);
        this.emitLine("end");
    }

    protected emitDescriptionBlock(lines: Sourcelike[]): void {
        this.emitCommentLines(lines, {
            firstLineStart: '@moduledoc """\n',
            lineStart: "",
            afterComment: '"""',
        });
    }

    protected emitModule(c: ClassType, moduleName: Name): void {
        this.emitBlock(
            ["defmodule ", this.nameWithNamespace(moduleName), " do"],
            () => {
                const structDescription = this.descriptionForType(c) ?? [];
                const attributeDescriptions: Sourcelike[][] = [];
                this.forEachClassProperty(c, "none", (name, jsonName, _p) => {
                    const attributeDescription =
                        this.descriptionForClassProperty(c, jsonName);
                    if (attributeDescription) {
                        attributeDescriptions.push([
                            "- `:",
                            name,
                            "` - ",
                            attributeDescription,
                        ]);
                    }
                });
                if (
                    structDescription.length > 0 ||
                    attributeDescriptions.length > 0
                ) {
                    this.emitDescription([
                        ...structDescription,
                        ...attributeDescriptions,
                    ]);
                    this.ensureBlankLine();
                }

                const requiredAttributes: Sourcelike[] = [];
                this.forEachClassProperty(c, "none", (name, _jsonName, p) => {
                    if (!p.isOptional) {
                        if (requiredAttributes.length === 0) {
                            requiredAttributes.push([":", name]);
                        } else {
                            requiredAttributes.push([", :", name]);
                        }
                    }
                });
                if (requiredAttributes.length > 0) {
                    this.emitLine(["@enforce_keys [", requiredAttributes, "]"]);
                }

                const attributeNames: Sourcelike[] = [];
                this.forEachClassProperty(c, "none", (name, _jsonName, _p) => {
                    if (attributeNames.length === 0) {
                        attributeNames.push([":", name]);
                    } else {
                        attributeNames.push([", :", name]);
                    }
                });

                this.emitLine(["defstruct [", attributeNames, "]"]);
                this._definedClasses.add(c);
                this.ensureBlankLine();

                const typeDefinitionTable: Sourcelike[][] = [
                    [["@type "], ["t :: %__MODULE__{"]],
                ];
                let count = c.getProperties().size;
                this.forEachClassProperty(c, "none", (name, _jsonName, p) => {
                    const last = --count === 0;
                    const attributeRow = [
                        [],
                        [
                            "  ",
                            name,
                            ": ",
                            this.elixirType(p.type),
                            p.isOptional ? " | nil" : "",
                            last ? "" : ",",
                        ],
                    ];
                    typeDefinitionTable.push(attributeRow);
                });
                typeDefinitionTable.push([[], ["}"]]);
                this.emitTable(typeDefinitionTable);
                if (this._options.justTypes) {
                    return;
                }

                this.forEachClassProperty(c, "none", (name, _jsonName, p) => {
                    const parentName = this.nameForNamedTypeWithNamespace(c);
                    if (
                        (p.type.isPrimitive() || p.type.kind === "array") &&
                        p.type.kind !== "any" &&
                        (!p.isOptional ||
                            ["integer", "double", "string", "array"].includes(
                                p.type.kind,
                            ))
                    ) {
                        this.emitPatternMatches([p.type], name, parentName);
                    }
                    if (p.type instanceof UnionType) {
                        const unionTypes = unionMembers(p.type);
                        const unionPrimitiveTypes = unionTypes.filter((type) =>
                            type.isPrimitive(),
                        );
                        if (unionTypes.length === unionPrimitiveTypes.length) {
                            return;
                        }

                        const unionTypesNonNull = unionTypes.filter(
                            (type) => type.kind !== "null",
                        );
                        if (unionTypesNonNull.length === 1) {
                            let suffix = "";
                            let itemTypes: Type[] = [];
                            if (unionTypesNonNull[0] instanceof ArrayType) {
                                suffix = "_element";
                                itemTypes = [
                                    ...unionTypesNonNull[0].getChildren(),
                                ];
                            } else if (
                                unionTypesNonNull[0] instanceof MapType
                            ) {
                                suffix = "_value";
                                itemTypes = [
                                    ...unionTypesNonNull[0].getChildren(),
                                ];
                            }

                            if (
                                itemTypes.length === 1 &&
                                itemTypes[0] instanceof UnionType
                            ) {
                                itemTypes = unionMembers(itemTypes[0]);
                            }

                            this.emitPatternMatches(
                                itemTypes,
                                name,
                                this.nameForNamedTypeWithNamespace(c),
                                suffix,
                                p.isOptional,
                            );
                        } else {
                            this.emitPatternMatches(
                                unionTypes,
                                name,
                                this.nameForNamedTypeWithNamespace(c),
                                "",
                                p.isOptional,
                            );
                        }
                    } else if (p.type.kind === "array") {
                        const arrayType = p.type as ArrayType;
                        if (arrayType.items instanceof UnionType) {
                            const unionType = arrayType.items;
                            const typesInUnion = unionMembers(unionType);

                            this.emitPatternMatches(
                                typesInUnion,
                                name,
                                this.nameForNamedTypeWithNamespace(c),
                                "_element",
                            );
                        }
                    } else if (p.type.kind === "map") {
                        const mapType = p.type as MapType;
                        const value = mapType.values;
                        if (value.isPrimitive() && value.kind !== "any") {
                            this.emitPatternMatches(
                                [value],
                                name,
                                parentName,
                                "_value",
                            );
                        } else if (mapType.values instanceof UnionType) {
                            const unionType = mapType.values;
                            const typesInUnion = unionMembers(unionType);

                            this.emitPatternMatches(
                                typesInUnion,
                                name,
                                this.nameForNamedTypeWithNamespace(c),
                                "_value",
                            );
                        }
                    }
                });
                let propCount = 0;
                this.forEachClassProperty(c, "none", (_name, _jsonName, _p) => {
                    propCount++;
                });
                const isEmpty = !propCount;
                this.ensureBlankLine();
                this.emitBlock(
                    [`def from_map(m)${isEmpty ? " when is_map(m)" : ""} do`],
                    () => {
                        this.emitLine(
                            "%",
                            this.nameWithNamespace(moduleName),
                            "{",
                        );
                        this.indent(() => {
                            this.forEachClassProperty(
                                c,
                                "none",
                                (name, jsonName, p) => {
                                    const expression = this.fromDynamic(
                                        p.type,
                                        stringEscape(jsonName),
                                        name,
                                        p.isOptional,
                                        p.type.isNullable,
                                    );
                                    this.emitLine(name, ": ", expression, ",");
                                },
                            );
                        });
                        this.emitLine("}");
                    },
                );
                this.ensureBlankLine();
                this.emitBlock("def from_json(json) do", () => {
                    this.emitMultiline(`json
			|> Jason.decode!()
			|> from_map()`);
                });
                this.ensureBlankLine();
                this.emitBlock(
                    [`def to_map(${isEmpty ? "_" : ""}struct) do`],
                    () => {
                        this.emitLine("%{");
                        this.indent(() => {
                            this.forEachClassProperty(
                                c,
                                "none",
                                (name, jsonName, p) => {
                                    const expression = this.toDynamic(
                                        p.type,
                                        name,
                                        p.isOptional,
                                    );
                                    this.emitLine([
                                        [`"${stringEscape(jsonName)}"`],
                                        [" => ", expression, ","],
                                    ]);
                                },
                            );
                        });
                        this.emitLine("}");
                    },
                );
                this.ensureBlankLine();
                this.emitBlock("def to_json(struct) do", () => {
                    this.emitMultiline(`struct
			|> to_map()
			|> Jason.encode!()`);
                });
            },
        );
    }

    private isValidAtom(str: string): boolean {
        function isLetter(char: string): boolean {
            return /^[A-Za-z_]$/.test(char);
        }

        function isLetterOrDigit(char: string): boolean {
            return /^[A-Za-z0-9_]$/.test(char);
        }

        if (str.length === 0) {
            return false;
        }

        const firstChar = str[0];
        if (!isLetter(firstChar)) {
            return false;
        }

        for (let i = 1; i < str.length; i++) {
            const char = str[i];

            if (
                !isLetterOrDigit(char) &&
                char !== "@" &&
                !(i === str.length - 1 && (char === "!" || char === "?"))
            ) {
                return false;
            }
        }

        return true;
    }

    protected emitEnum(e: EnumType, enumName: Name): void {
        this.emitBlock(
            ["defmodule ", this.nameWithNamespace(enumName), " do"],
            () => {
                this.emitDescription(this.descriptionForType(e));
                this.emitLine("@valid_enum_members [");
                this.indent(() => {
                    this.forEachEnumCase(e, "none", (_name, json) => {
                        if (this.isValidAtom(json)) {
                            this.emitLine(":", json, ",");
                        } else {
                            this.emitLine(":", `"${stringEscape(json)}"`, ",");
                        }
                    });
                });

                this.emitLine("]");

                this.ensureBlankLine();

                this.emitMultiline(`def valid_atom?(value), do: value in @valid_enum_members

def valid_atom_string?(value) do
	try do
			atom = String.to_existing_atom(value)
			atom in @valid_enum_members
	rescue
			ArgumentError -> false
	end
end

def encode(value) do
	if valid_atom?(value) do
			Atom.to_string(value)
	else
			{:error, "Unexpected value when encoding atom: #{inspect(value)}"}
	end
end

def decode(value) do
	if valid_atom_string?(value) do
			String.to_existing_atom(value)
	else
			{:error, "Unexpected value when decoding atom: #{inspect(value)}"}
	end
end

def from_json(json) do
	json
	|> Jason.decode!()
	|> decode()
end

def to_json(data) do
	data
	|> encode()
	|> Jason.encode!()
end`);
            },
        );
    }

    protected emitUnion(_u: UnionType, _unionName: Name): void {}

    protected emitSourceStructure(): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
        } else if (!this._options.justTypes) {
            this.emitUsageGuide(
                this.topLevelExamples((_t, name) => {
                    const variable = modifySource(snakeCase, name);
                    const module = this.nameWithNamespace(name);
                    return [
                        [variable, " = ", module, ".from_json(json)"],
                        ["json = ", module, ".to_json(", variable, ")"],
                    ];
                }),
                ["jason"],
            );
        }

        this.ensureBlankLine();

        this.forEachNamedType(
            "leading-and-interposing",
            (c: ClassType, n: Name) => this.emitModule(c, n),
            (e, n) => this.emitEnum(e, n),
            (u, n) => this.emitUnion(u, n),
        );

        if (!this._options.justTypes) {
            this.forEachTopLevel(
                "leading-and-interposing",
                (topLevel, name) => {
                    const isTopLevelArray = topLevel.kind === "array";

                    this.emitBlock(
                        ["defmodule ", this.nameWithNamespace(name), " do"],
                        () => {
                            const description =
                                this.descriptionForType(topLevel) ?? [];
                            if (description.length > 0) {
                                this.emitDescription([...description]);
                                this.ensureBlankLine();
                            }

                            if (isTopLevelArray) {
                                const arrayElement = (topLevel as ArrayType)
                                    .items;
                                const elementModule = arrayElement.isPrimitive()
                                    ? ""
                                    : this.nameForNamedTypeWithNamespace(
                                          arrayElement,
                                      );

                                let isUnion = false;

                                if (arrayElement instanceof UnionType) {
                                    this.emitPatternMatches(
                                        unionMembers(arrayElement),
                                        "element",
                                        name,
                                    );
                                    isUnion = true;
                                } else if (arrayElement.isPrimitive()) {
                                    this.emitPatternMatches(
                                        [arrayElement],
                                        "element",
                                        name,
                                        "",
                                        false,
                                        true,
                                    );
                                    isUnion = true;
                                }

                                this.emitBlock("def from_json(json) do", () => {
                                    this.emitLine("json");
                                    this.emitLine("|> Jason.decode!()");
                                    this.emitLine(
                                        "|> Enum.map(&",
                                        isUnion
                                            ? ["decode_element/1)"]
                                            : [elementModule, ".from_map/1)"],
                                    );
                                });

                                this.ensureBlankLine();

                                this.emitBlock("def to_json(list) do", () => {
                                    this.emitLine(
                                        "Enum.map(list, &",
                                        isUnion
                                            ? ["encode_element/1)"]
                                            : [elementModule, ".to_map/1)"],
                                    );
                                    this.emitLine("|> Jason.encode!()");
                                });
                            } else {
                                if (topLevel instanceof UnionType) {
                                    this.emitPatternMatches(
                                        unionMembers(topLevel),
                                        "value",
                                        name,
                                    );
                                }
                                if (topLevel instanceof MapType) {
                                    this.emitLine(
                                        this.patternMatchClauseDecode(
                                            topLevel,
                                            "value",
                                        ),
                                    );
                                    this.ensureBlankLine();
                                }

                                this.emitBlock("def from_json(json) do", () => {
                                    this.emitLine("json");
                                    this.emitLine("|> Jason.decode!()");
                                    if (
                                        topLevel instanceof MapType ||
                                        topLevel instanceof UnionType
                                    ) {
                                        this.emitLine("|> decode_value()");
                                    }
                                });

                                this.ensureBlankLine();

                                this.emitBlock("def to_json(data) do", () => {
                                    if (topLevel instanceof UnionType) {
                                        this.emitLine("data |> encode_value()");
                                        this.emitLine("|> Jason.encode!()");
                                    } else {
                                        this.emitLine("Jason.encode!(data)");
                                    }
                                });
                            }
                        },
                    );
                },
                (t) =>
                    t instanceof UnionType ||
                    this.namedTypeToNameForTopLevel(t) === undefined,
            );
        }
    }
}
