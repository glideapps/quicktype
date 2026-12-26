import { modifySource } from "../../Source.js";
import {
    ConvenienceRenderer,
    type ForbiddenWordsInfo,
} from "../../ConvenienceRenderer.js";
import { DependencyName, type Name, type Namer } from "../../Naming.js";
import type { RenderContext } from "../../Renderer.js";
import { snakeCase } from "../../support/Strings.js";
import type { OptionValues } from "../../RendererOptions/index.js";
import type { Sourcelike } from "../../Source.js";
import { defined, panic } from "../../support/Support.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import {
    type ClassProperty,
    ClassType,
    type DiscriminatedUnion,
    type EnumType,
    type Type,
    type UnionType,
    discriminatedUnionForType,
} from "../../Type/index.js";
import type { TypeKind } from "../../Type/index.js";
import {
    matchType,
    nullableFromUnion,
    removeNullFromUnion,
} from "../../Type/TypeUtils.js";

import { boxedTypeName, keywords, reservedTypeNames } from "./constants.js";
import type { bloodOptions } from "./language.js";
import {
    pascalNamingFunction,
    snakeNamingFunction,
    stringEscape,
} from "./utils.js";

const maxDerivedEnumCases = 100;

// The JSON tokens that can start a value of the given kind.
function tokensForKind(kind: TypeKind): string {
    switch (kind) {
        case "bool":
            return ".True | .False";
        case "integer":
        case "double":
            return ".Number";
        case "string":
        case "enum":
            return ".Str";
        case "array":
            return ".OpenList";
        case "class":
        case "map":
            return ".Open";
        default:
            return panic(`Unexpected union member kind ${kind}`);
    }
}

export class BloodRenderer extends ConvenienceRenderer {
    private _needsBoxed = false;

    // The structs that read only the discriminator of a union
    private readonly _tagNames = new Map<Type, Name>();

    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<typeof bloodOptions>,
    ) {
        super(targetLanguage, renderContext);
    }

    protected makeNamedTypeNamer(): Namer {
        return pascalNamingFunction;
    }

    protected makeNamedTypeDependencyNames(
        t: Type,
        name: Name,
    ): DependencyName[] {
        if (discriminatedUnionForType(t)?.isInlined !== false) return [];
        const tagName = new DependencyName(
            pascalNamingFunction,
            name.order,
            (lookup) => `${lookup(name)}_tag`,
        );
        this._tagNames.set(t, tagName);
        return [tagName];
    }

    protected namerForObjectProperty(): Namer | null {
        return snakeNamingFunction;
    }

    protected makeUnionMemberNamer(): Namer | null {
        return pascalNamingFunction;
    }

    protected makeEnumCaseNamer(): Namer | null {
        return pascalNamingFunction;
    }

    protected forbiddenNamesForGlobalNamespace(): readonly string[] {
        return [...keywords, ...reservedTypeNames];
    }

    protected forbiddenForObjectProperties(
        _c: ClassType,
        _className: Name,
    ): ForbiddenWordsInfo {
        return { names: [...keywords], includeGlobalForbidden: false };
    }

    protected forbiddenForUnionMembers(
        _u: UnionType,
        _unionName: Name,
    ): ForbiddenWordsInfo {
        return { names: [...keywords], includeGlobalForbidden: false };
    }

    protected forbiddenForEnumCases(
        _e: EnumType,
        _enumName: Name,
    ): ForbiddenWordsInfo {
        return { names: [...keywords], includeGlobalForbidden: false };
    }

    protected get commentLineStart(): string {
        return "/// ";
    }

    protected get plainCommentLineStart(): string {
        return "// ";
    }

    protected isImplicitCycleBreaker(t: Type): boolean {
        return t.kind === "array" || t.kind === "map";
    }

    // Every cycle goes through a class, and a struct can't contain itself without indirection.
    protected canBreakCycles(t: Type): boolean {
        return t instanceof ClassType;
    }

    private bloodType(t: Type, isIndirect = false): Sourcelike {
        return matchType<Sourcelike>(
            t,
            (_anyType) => "std.json.Value",
            (_nullType) => "Option<std.json.Value>",
            (_boolType) => "bool",
            (_integerType) => "i64",
            (_doubleType) => "f64",
            (_stringType) => "str",
            (arrayType) => ["Vec<", this.bloodType(arrayType.items, true), ">"],
            (classType) => {
                const name = this.nameForNamedType(classType);
                if (isIndirect || !this.isCycleBreakerType(classType))
                    return name;
                this._needsBoxed = true;
                return [boxedTypeName, "<", name, ">"];
            },
            (mapType) => [
                "Map<str, ",
                this.bloodType(mapType.values, true),
                ">",
            ],
            (enumType) => this.nameForNamedType(enumType),
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null)
                    return [
                        "Option<",
                        this.bloodType(nullable, isIndirect),
                        ">",
                    ];
                const [hasNull] = removeNullFromUnion(unionType);
                const name = this.nameForNamedType(unionType);
                return hasNull !== null ? ["Option<", name, ">"] : name;
            },
        );
    }

    private emitBlock(line: Sourcelike, f: () => void, close = "}"): void {
        this.emitLine(line, " {");
        this.indent(f);
        this.emitLine(close);
    }

    private emitProperty(
        c: ClassType,
        name: Name,
        jsonName: string,
        p: ClassProperty,
        visibility = "pub ",
    ): void {
        this.emitDescription(this.descriptionForClassProperty(c, jsonName));

        const type = this.bloodType(p.type);
        // `null` already stands for a missing value in types that include it.
        const omit =
            p.isOptional && p.type.kind !== "any" && !p.type.isNullable;
        const isOption = p.type.kind !== "any" && p.type.isNullable;

        const args: string[] = [];
        if (this.sourcelikeToString(name) !== jsonName) {
            args.push(`rename: "${stringEscape(jsonName)}"`);
        }
        if (omit) {
            args.push("omit_empty: true");
        }
        if (args.length > 0) {
            this.emitLine("@std.Json(", args.join(", "), ")");
        }
        this.emitLine(
            visibility,
            name,
            ": ",
            p.isOptional && !isOption ? ["Option<", type, ">"] : type,
            ",",
        );
    }

    private emitStruct(c: ClassType, className: Name): void {
        if (this.isInlinedInUnion(c)) return;

        this.emitDescription(this.descriptionForType(c));
        this.emitLine("@derive(std.Json)");
        this.emitBlock(["pub struct ", className], () =>
            this.forEachClassProperty(c, "none", (name, jsonName, p) =>
                this.emitProperty(c, name, jsonName, p),
            ),
        );
    }

    private emitEnum(e: EnumType, enumName: Name): void {
        // `rename` can't be empty, and deriving for many cases exceeds the compiler's step budget.
        const canDerive =
            !e.cases.has("") && e.cases.size <= maxDerivedEnumCases;

        this.emitDescription(this.descriptionForType(e));
        this.emitLine("@derive(Copy, Eq", canDerive ? ", std.Json" : "", ")");
        this.emitBlock(["pub enum ", enumName], () =>
            this.forEachEnumCase(e, "none", (name, jsonName) => {
                if (canDerive && this.sourcelikeToString(name) !== jsonName) {
                    this.emitLine(
                        '@std.Json(rename: "',
                        stringEscape(jsonName),
                        '")',
                    );
                }
                this.emitLine(name, ",");
            }),
        );
        if (canDerive) return;

        this.emitLine();
        this.emitJsonImpl(
            ["impl std.Json for ", enumName],
            enumName,
            enumName,
            () => {
                this.emitBlock("let s = match x", () =>
                    this.forEachEnumCase(e, "none", (name, jsonName) => {
                        this.emitLine(
                            ".",
                            name,
                            ' => "',
                            stringEscape(jsonName),
                            '",',
                        );
                    }),
                );
                this.emitLine("std.json.put_str(mut out, mut at, s)");
            },
            () => {
                this.emitLine("let start = std.json.skip_ws(bytes, at)");
                this.emitLine(
                    "let s: str = std.Json.from_json_at(bytes, mut at, depth)?",
                );
                this.emitBlock("match s", () => {
                    this.forEachEnumCase(e, "none", (name, jsonName) => {
                        this.emitLine(
                            '"',
                            stringEscape(jsonName),
                            '" => .',
                            name,
                            ",",
                        );
                    });
                    this.emitLine(
                        '_ => fail std.json.Bad { at: start, field: .None, expected: "',
                        enumName,
                        '", found: .Str },',
                    );
                });
            },
        );
    }

    private emitJsonImpl(
        header: Sourcelike,
        type: Sourcelike,
        expected: Sourcelike,
        emitToJson: () => void,
        emitFromJsonAt: () => void,
    ): void {
        const fails = " fails { std.json.Bad }";
        this.emitBlock(header, () => {
            this.emitBlock(
                "fn to_json(x: Self, mut out: [u8], mut at: u64)",
                emitToJson,
            );
            this.emitLine();
            this.emitBlock(
                ["fn from_json(bytes: [u8], mut at: u64) -> ", type, fails],
                () => {
                    this.emitLine("std.Json.from_json_at(bytes, mut at, 0)?");
                },
            );
            this.emitLine();
            this.emitBlock(
                [
                    "fn from_json_at(bytes: [u8], mut at: u64, depth: u64) -> ",
                    type,
                    fails,
                ],
                emitFromJsonAt,
            );
            this.emitLine();
            this.emitBlock(["fn absent() -> ", type, fails], () => {
                this.emitLine(
                    'fail std.json.Bad { at: 0, field: .None, expected: "',
                    expected,
                    '", found: .Missing }',
                );
            });
        });
    }

    /** A struct that has only the property that tells objects apart. */
    private emitTag(tagName: Name, property: string): void {
        this.emitLine("@derive(std.Json)");
        this.emitBlock(["struct ", tagName], () => {
            if (property !== "value") {
                this.emitLine(
                    '@std.Json(rename: "',
                    stringEscape(property),
                    '")',
                );
            }

            this.emitLine("value: str,");
        });
    }

    private emitInlinedUnion(
        u: UnionType,
        unionName: Name,
        { property, values }: DiscriminatedUnion,
    ): void {
        const [, nonNulls] = removeNullFromUnion(u);

        this.emitDescription(this.descriptionForType(u));
        this.emitLine("@derive(std.Json)");
        this.emitLine('@std.Json(tag: "', stringEscape(property), '")');
        this.emitBlock(["pub enum ", unionName], () =>
            this.forEachUnionMember(u, nonNulls, "none", null, (name, t) => {
                const c = t as ClassType;
                const value = defined(values.get(c));
                this.emitDescription(this.descriptionForType(c));
                if (this.sourcelikeToString(name) !== value) {
                    this.emitLine(
                        '@std.Json(rename: "',
                        stringEscape(value),
                        '")',
                    );
                }

                if (c.getProperties().size === 0) {
                    this.emitLine(name, ",");
                    return;
                }

                this.emitBlock(
                    name,
                    () =>
                        this.forEachClassProperty(
                            c,
                            "none",
                            (propertyName, jsonName, p) =>
                                this.emitProperty(
                                    c,
                                    propertyName,
                                    jsonName,
                                    p,
                                    "",
                                ),
                        ),
                    "},",
                );
            }),
        );
    }

    // `@derive(std.Json)` tags enum variants with their names, so a union has to
    // implement `std.Json` itself, picking the variant by the value's first token.
    private emitUnion(u: UnionType, unionName: Name): void {
        const discriminated = discriminatedUnionForType(u);
        if (discriminated?.isInlined === true) {
            this.emitInlinedUnion(u, unionName, discriminated);
            return;
        }

        const [, nonNulls] = removeNullFromUnion(u);

        this.emitDescription(this.descriptionForType(u));
        this.emitBlock(["pub enum ", unionName], () =>
            this.forEachUnionMember(u, nonNulls, "none", null, (name, t) => {
                this.emitLine(name, "(", this.bloodType(t), "),");
            }),
        );
        this.emitLine();

        const tagName = this._tagNames.get(u);
        if (discriminated !== undefined && tagName !== undefined) {
            this.emitTag(tagName, discriminated.property);
            this.emitLine();
        }

        const read = "std.Json.from_json_at(bytes, mut at, depth)?";
        const integer = u.findMember("integer");
        const double = u.findMember("double");

        this.emitJsonImpl(
            ["impl std.Json for ", unionName],
            unionName,
            unionName,
            () =>
                this.emitBlock("match x", () =>
                    this.forEachUnionMember(
                        u,
                        nonNulls,
                        "none",
                        null,
                        (name, _t) => {
                            this.emitLine(
                                ".",
                                name,
                                "(v) => std.Json.to_json(v, mut out, mut at),",
                            );
                        },
                    ),
                ),
            () => {
                this.emitLine("let start = std.json.skip_ws(bytes, at)");
                this.emitLine("let after = start");
                if (discriminated !== undefined && tagName !== undefined) {
                    this.emitLine(
                        "let tag: ",
                        tagName,
                        " = std.Json.from_json_at(bytes, mut after, depth)?",
                    );
                    this.emitBlock("match tag.value", () => {
                        this.forEachUnionMember(
                            u,
                            nonNulls,
                            "none",
                            null,
                            (name, t) =>
                                this.emitLine(
                                    '"',
                                    stringEscape(
                                        defined(
                                            discriminated.values.get(
                                                t as ClassType,
                                            ),
                                        ),
                                    ),
                                    '" => .',
                                    name,
                                    "(",
                                    read,
                                    "),",
                                ),
                        );
                        this.emitLine(
                            '_ => fail std.json.Bad { at: start, field: .None, expected: "',
                            unionName,
                            '", found: .Str },',
                        );
                    });
                    return;
                }

                this.emitBlock("match std.json.lex(bytes, mut after)", () => {
                    this.forEachUnionMember(
                        u,
                        nonNulls,
                        "none",
                        null,
                        (name, t) => {
                            if (t.kind === "integer" && double !== undefined)
                                return;
                            const tokens = tokensForKind(t.kind);
                            if (t.kind === "double" && integer !== undefined) {
                                // Read whole numbers that fit as integers, all others as doubles.
                                this.emitBlock(
                                    [tokens, " => try"],
                                    () => {
                                        this.emitLine("let end = start");
                                        this.emitLine(
                                            "let v: i64 = std.Json.from_json_at(bytes, mut end, depth)?",
                                        );
                                        this.emitLine("at = end");
                                        this.emitLine(
                                            unionName,
                                            ".",
                                            this.nameForUnionMember(u, integer),
                                            "(v)",
                                        );
                                    },
                                    "} catch {",
                                );
                                this.indent(() =>
                                    this.emitLine(
                                        "std.json.Bad { .. } => ",
                                        unionName,
                                        ".",
                                        name,
                                        "(",
                                        read,
                                        "),",
                                    ),
                                );
                                this.emitLine("},");
                            } else {
                                this.emitLine(
                                    tokens,
                                    " => .",
                                    name,
                                    "(",
                                    read,
                                    "),",
                                );
                            }
                        },
                    );
                    this.emitLine(
                        'found => fail std.json.Bad { at: start, field: .None, expected: "',
                        unionName,
                        '", found },',
                    );
                });
            },
        );
    }

    // `Box` doesn't implement `std.Json`, and only the type's own namespace may add that.
    private emitBoxed(): void {
        const type = `${boxedTypeName}<T>`;
        this.emitLine(
            "/// A value on the heap, which lets a type contain itself.",
        );
        this.emitBlock(["pub struct ", type], () =>
            this.emitLine("pub value: Box<T>,"),
        );
        this.emitLine();
        this.emitJsonImpl(
            ["impl<T: std.Json> std.Json for ", type],
            type,
            "a value",
            () =>
                this.emitLine(
                    "std.Json.to_json<T>(x.value.view(), mut out, mut at)",
                ),
            () => {
                this.emitLine(
                    "let value: T = std.Json.from_json_at(bytes, mut at, depth)?",
                );
                this.emitLine(boxedTypeName, " { value: Box.new(move value) }");
            },
        );
    }

    // Blood has no plain type aliases, so wrap the type. The JSON is that of `value`.
    private emitTopLevelWrapper(t: Type, name: Name): void {
        this.emitLine("@derive(std.Json)");
        this.emitLine("@std.Json(transparent)");
        this.emitBlock(["pub struct ", name], () =>
            this.emitLine("pub value: ", this.bloodType(t), ","),
        );
    }

    protected emitLeadingComments(): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
            return;
        }

        if (this.topLevels.size === 0) return;

        this.emitUsageGuide(
            this.topLevelExamples((_t, name) => {
                const variable = modifySource(snakeCase, name);
                return [
                    ["let ", variable, " = std.json.decode<", name, ">(text)?"],
                    ["let text = std.json.encode(", variable, ")"],
                ];
            }),
        );
    }

    protected emitSourceStructure(): void {
        this.emitLeadingComments();
        this.ensureBlankLine();
        this.emitLine("namespace ", this._options.namespace);

        this.forEachTopLevel(
            "leading-and-interposing",
            (t, name) => this.emitTopLevelWrapper(t, name),
            (t) => this.namedTypeToNameForTopLevel(t) === undefined,
        );
        this.forEachNamedType(
            "leading-and-interposing",
            (c: ClassType, name: Name) => this.emitStruct(c, name),
            (e, name) => this.emitEnum(e, name),
            (u, name) => this.emitUnion(u, name),
        );
        if (this._needsBoxed) {
            this.ensureBlankLine();
            this.emitBoxed();
        }
    }
}
