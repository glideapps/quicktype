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
import type { OptionValues } from "../../RendererOptions/index.js";
import { type Sourcelike, modifySource } from "../../Source.js";
import { snakeCase } from "../../support/Strings.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import {
    ArrayType,
    type ClassProperty,
    ClassType,
    type EnumType,
    MapType,
    type Type,
    type UnionType,
    discriminatedUnionForType,
    isPrimitiveStringTypeKind,
} from "../../Type/index.js";
import {
    matchType,
    nullableFromUnion,
    removeNullFromUnion,
} from "../../Type/TypeUtils.js";

import { dryStructConstants, globals } from "./constants.js";
import type { rubyOptions } from "./language.js";
import {
    Strictness,
    forbiddenForObjectProperties,
    memberNameStyle,
    simpleNameStyle,
    stringEscape,
} from "./utils.js";

export class RubyRenderer extends ConvenienceRenderer {
    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<typeof rubyOptions>,
    ) {
        super(targetLanguage, renderContext);
    }

    protected get commentLineStart(): string {
        return "# ";
    }

    protected get needsTypeDeclarationBeforeUse(): boolean {
        return true;
    }

    // Classes and the unions that are emitted as classes (emitUnion) can be
    // forward declared with `class Name < Dry::Struct; end`.
    protected canBeForwardDeclared(t: Type): boolean {
        if (t.kind === "class") return true;
        return t.kind === "union" && this.unionNeedsName(t as UnionType);
    }

    protected forbiddenNamesForGlobalNamespace(): readonly string[] {
        return [
            ...globals,
            "Types",
            "JSON",
            "Dry",
            "Constructor",
            "Self",
            // Without a namespace, these names refer to the constants that the
            // generated classes inherit from `Dry::Struct`.
            ...(this._options.namespace === "" ? dryStructConstants : []),
        ] as const;
    }

    protected forbiddenForObjectProperties(
        _c: ClassType,
        _classNamed: Name,
    ): ForbiddenWordsInfo {
        return {
            names: forbiddenForObjectProperties,
            includeGlobalForbidden: true,
        };
    }

    protected forbiddenForUnionMembers(
        _u: UnionType,
        _unionNamed: Name,
    ): ForbiddenWordsInfo {
        return {
            names: forbiddenForObjectProperties,
            includeGlobalForbidden: true,
        };
    }

    protected makeNamedTypeNamer(): Namer {
        return new Namer("types", (n) => simpleNameStyle(n, true), []);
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

    private dryType(t: Type, isOptional = false): Sourcelike {
        const optional = isOptional ? ".optional" : "";
        const pattern = (type: Type): Sourcelike => {
            const regex = patternForType(type);
            return regex === undefined
                ? ""
                : `.constrained(format: Regexp.new("${stringEscape(regex)}"))`;
        };
        const cardinality = (type: Type): string => {
            const [min, max] = minMaxItemsForType(type) ?? [];
            const constraints = [
                min === undefined ? undefined : `min_size: ${min}`,
                max === undefined ? undefined : `max_size: ${max}`,
            ].filter((x): x is string => x !== undefined);
            return constraints.length === 0
                ? ""
                : `.constrained(${constraints.join(", ")})`;
        };
        const minMax = (type: Type): string => {
            const [min, max] = minMaxValueForType(type) ?? [];
            const constraints = [
                min === undefined ? undefined : `gteq: ${min}`,
                max === undefined ? undefined : `lteq: ${max}`,
            ].filter((x): x is string => x !== undefined);
            return constraints.length === 0
                ? ""
                : `.constrained(${constraints.join(", ")})`;
        };
        const length = (type: Type): string => {
            const [min, max] = minMaxLengthForType(type) ?? [];
            const constraints = [
                min === undefined ? undefined : `min_size: ${min}`,
                max === undefined ? undefined : `max_size: ${max}`,
            ].filter((x): x is string => x !== undefined);
            return constraints.length === 0
                ? ""
                : `.constrained(${constraints.join(", ")})`;
        };
        return matchType<Sourcelike>(
            t,
            (_anyType) => ["Types::Any", optional],
            (_nullType) => ["Types::Nil", optional],
            (_boolType) => ["Types::Bool", optional],
            (integerType) => ["Types::Integer", minMax(integerType), optional],
            (doubleType) => {
                const constraint = minMax(doubleType);
                if (constraint === "") return ["Types::Double", optional];
                // `Types::Double` is a sum, whose constraint also runs on
                // values that aren't numbers, and raises for them.
                return [
                    `(Types::Strict::Float${constraint} | Types::Strict::Integer${constraint})`,
                    optional,
                ];
            },
            (stringType) => [
                "Types::String",
                length(stringType),
                pattern(stringType),
                optional,
            ],
            (arrayType) => [
                "Types.Array(",
                this.dryType(arrayType.items),
                ")",
                cardinality(arrayType),
                optional,
            ],
            (classType) => [this.nameForNamedType(classType), optional],
            (mapType) => [
                "Types::Hash.meta(of: ",
                this.dryType(mapType.values),
                ")",
                optional,
            ],
            (enumType) => [
                "Types::",
                this.nameForNamedType(enumType),
                optional,
            ],
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null) {
                    return [this.dryType(nullable), ".optional"];
                }

                return [
                    "Types.Instance(",
                    this.nameForNamedType(unionType),
                    ")",
                    optional,
                ];
            },
            (transformed) => [
                transformed.kind === "uuid"
                    ? "Types::String.constrained(format: /\\A[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\\z/i)"
                    : "Types::String.constrained(format: /\\A\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d(?:\\.\\d+)?(?:Z|[+-]\\d\\d:\\d\\d)\\z/i)",
                optional,
            ],
        );
    }

    private exampleUse(
        t: Type,
        exp: Sourcelike,
        depth = 6,
        optional = false,
    ): Sourcelike {
        if (depth-- <= 0) {
            return exp;
        }

        const safeNav = optional ? "&" : "";

        return matchType<Sourcelike>(
            t,
            (_anyType) => exp,
            (_nullType) => [exp, ".nil?"],
            (_boolType) => exp,
            (_integerType) => [exp, ".even?"],
            (_doubleType) => exp,
            (_stringType) => exp,
            (arrayType) =>
                this.exampleUse(
                    arrayType.items,
                    [exp, safeNav, ".first"],
                    depth,
                ),
            (classType) => {
                let info: { name: Name; prop: ClassProperty } | undefined;
                this.forEachClassProperty(
                    classType,
                    "none",
                    (name, _json, prop) => {
                        if (
                            ["class", "map", "array"].includes(prop.type.kind)
                        ) {
                            info = { name, prop };
                        } else if (info === undefined) {
                            info = { name, prop };
                        }
                    },
                );
                if (info !== undefined) {
                    return this.exampleUse(
                        info.prop.type,
                        [exp, safeNav, ".", info.name],
                        depth,
                        info.prop.isOptional,
                    );
                }

                return exp;
            },
            (mapType) =>
                this.exampleUse(mapType.values, [exp, safeNav, '["…"]'], depth),
            (enumType) => {
                let name: Name | undefined;
                // FIXME: This is a terrible way to get the first enum case name.
                this.forEachEnumCase(enumType, "none", (theName) => {
                    if (name === undefined) {
                        name = theName;
                    }
                });
                if (name !== undefined) {
                    return [
                        exp,
                        " == ",
                        this.nameForNamedType(enumType),
                        "::",
                        name,
                    ];
                }

                return exp;
            },
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null) {
                    if (["class", "map", "array"].includes(nullable.kind)) {
                        return this.exampleUse(nullable, exp, depth, true);
                    }

                    return [exp, ".nil?"];
                }

                return exp;
            },
            (_transformed) => exp,
        );
    }

    private jsonSample(t: Type): Sourcelike {
        function inner(): string {
            if (t instanceof ArrayType) {
                return "[…]";
            }
            if (t instanceof MapType) {
                return "{…}";
            }
            if (t instanceof ClassType) {
                return "{…}";
            }

            return "…";
        }

        return `"${inner()}"`;
    }

    private fromDynamic(
        t: Type,
        e: Sourcelike,
        optional = false,
        castPrimitives = false,
    ): Sourcelike {
        const primitiveCast = [this.dryType(t, optional), "[", e, "]"];
        const primitive = castPrimitives ? primitiveCast : e;
        const safeAccess = optional ? "&" : "";
        return matchType<Sourcelike>(
            t,
            (_anyType) => primitive,
            (_nullType) => primitive,
            (_boolType) => primitive,
            (_integerType) => primitive,
            (_doubleType) => primitive,
            (_stringType) => primitive,
            (arrayType) => [
                e,
                safeAccess,
                ".map { |x| ",
                this.fromDynamic(arrayType.items, "x", false, true),
                " }",
            ],
            (classType) => {
                const expression = [
                    this.nameForNamedType(classType),
                    ".from_dynamic!(",
                    e,
                    ")",
                ];
                return optional ? [e, " ? ", expression, " : nil"] : expression;
            },
            (mapType) => [
                ["Types::Hash", optional ? ".optional" : "", "[", e, "]"],
                safeAccess,
                ".map { |k, v| [k, ",
                this.fromDynamic(mapType.values, "v", false, true),
                "] }",
                safeAccess,
                ".to_h",
            ],
            (enumType) => {
                const expression = [
                    "Types::",
                    this.nameForNamedType(enumType),
                    "[",
                    e,
                    "]",
                ];
                return optional
                    ? [e, ".nil? ? nil : ", expression]
                    : expression;
            },
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null) {
                    return this.fromDynamic(nullable, e, true);
                }

                const expression = [
                    this.nameForNamedType(unionType),
                    ".from_dynamic!(",
                    e,
                    ")",
                ];
                return optional ? [e, " ? ", expression, " : nil"] : expression;
            },
            (_transformed) => primitive,
        );
    }

    private toDynamic(t: Type, e: Sourcelike, optional = false): Sourcelike {
        if (this.marshalsImplicitlyToDynamic(t)) {
            return e;
        }

        return matchType<Sourcelike>(
            t,
            (_anyType) => e,
            (_nullType) => e,
            (_boolType) => e,
            (_integerType) => e,
            (_doubleType) => e,
            (_stringType) => e,
            (arrayType) => [
                e,
                optional ? "&" : "",
                ".map { |x| ",
                this.toDynamic(arrayType.items, "x"),
                " }",
            ],
            (_classType) => [e, optional ? "&" : "", ".to_dynamic"],
            (mapType) => [
                e,
                optional ? "&" : "",
                ".map { |k, v| [k, ",
                this.toDynamic(mapType.values, "v"),
                "] }",
                optional ? "&" : "",
                ".to_h",
            ],
            (_enumType) => e,
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null) {
                    return this.toDynamic(nullable, e, true);
                }

                if (this.marshalsImplicitlyToDynamic(unionType)) {
                    return e;
                }

                return [e, optional ? "&" : "", ".to_dynamic"];
            },
            (_transformed) => e,
        );
    }

    private marshalsImplicitlyToDynamic(t: Type): boolean {
        return matchType<boolean>(
            t,
            (_anyType) => true,
            (_nullType) => true,
            (_boolType) => true,
            (_integerType) => true,
            (_doubleType) => true,
            (_stringType) => true,
            (arrayType) => this.marshalsImplicitlyToDynamic(arrayType.items),
            (_classType) => false,
            (mapType) => this.marshalsImplicitlyToDynamic(mapType.values),
            (_enumType) => true,
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null) {
                    return this.marshalsImplicitlyToDynamic(nullable);
                }

                return false;
            },
            (_transformed) => true,
        );
    }

    // This is only to be used to allow class properties to possibly
    // marshal implicitly. They are allowed to do this because they will
    // be checked in Dry::Struct.new
    private propertyTypeMarshalsImplicitlyFromDynamic(t: Type): boolean {
        return matchType<boolean>(
            t,
            (_anyType) => true,
            (_nullType) => true,
            (_boolType) => true,
            (_integerType) => true,
            (_doubleType) => true,
            (_stringType) => true,
            (arrayType) =>
                this.propertyTypeMarshalsImplicitlyFromDynamic(arrayType.items),
            (_classType) => false,
            // Map properties must be checked because Dry:Types doesn't have a generic Map
            (_mapType) => false,
            (_enumType) => true,
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null) {
                    return this.propertyTypeMarshalsImplicitlyFromDynamic(
                        nullable,
                    );
                }

                return false;
            },
            (_transformed) => true,
        );
    }

    private emitBlock(source: Sourcelike, emit: () => void): void {
        this.emitLine(source);
        this.indent(emit);
        this.emitLine("end");
    }

    private emitModule(emit: () => void): void {
        const emitModuleInner = (moduleName: string): void => {
            const [firstModule, ...subModules] = moduleName.split("::");
            if (subModules.length > 0) {
                this.emitBlock(["module ", firstModule], () => {
                    emitModuleInner(subModules.join("::"));
                });
            } else {
                this.emitBlock(["module ", moduleName], emit);
            }
        };

        if (
            this._options.namespace !== undefined &&
            this._options.namespace !== ""
        ) {
            emitModuleInner(this._options.namespace);
        } else {
            emit();
        }
    }

    private emitClass(c: ClassType, className: Name): void {
        this.emitDescription(this.descriptionForType(c));
        this.emitBlock(["class ", className, " < Dry::Struct"], () => {
            let table: Sourcelike[][] = [];
            let count = c.getProperties().size;
            this.forEachClassProperty(c, "none", (name, jsonName, p) => {
                const last = --count === 0;
                const description = this.descriptionForClassProperty(
                    c,
                    jsonName,
                );
                const attribute = [
                    ["attribute :", name, ","],
                    [
                        " ",
                        this.dryType(p.type),
                        p.isOptional ? ".optional" : "",
                    ],
                ];
                if (description !== undefined) {
                    if (table.length > 0) {
                        this.emitTable(table);
                        table = [];
                    }

                    this.ensureBlankLine();
                    this.emitDescriptionBlock(description);
                    this.emitLine(attribute);
                    if (!last) {
                        this.ensureBlankLine();
                    }
                } else {
                    table.push(attribute);
                }
            });
            if (table.length > 0) {
                this.emitTable(table);
            }

            if (this._options.justTypes) {
                return;
            }

            this.ensureBlankLine();
            this.emitBlock(["def self.from_dynamic!(d)"], () => {
                this.emitLine("d = Types::Hash[d]");
                this.emitLine("new(");
                this.indent(() => {
                    const inits: Sourcelike[][] = [];
                    this.forEachClassProperty(
                        c,
                        "none",
                        (name, jsonName, p) => {
                            const dynamic = p.isOptional
                                ? // If key is not found in hash, this will be nil
                                  `d["${stringEscape(jsonName)}"]`
                                : // This will raise a runtime error if the key is not found in the hash
                                  `d.fetch("${stringEscape(jsonName)}")`;

                            if (p.isOptional && !p.type.isNullable) {
                                const key = stringEscape(jsonName);
                                const strict = this.fromDynamic(
                                    p.type,
                                    dynamic,
                                    false,
                                    true,
                                );
                                inits.push([
                                    [name, ": "],
                                    [`d.key?("${key}") ? `, strict, " : nil,"],
                                ]);
                                return;
                            }
                            if (
                                this.propertyTypeMarshalsImplicitlyFromDynamic(
                                    p.type,
                                )
                            ) {
                                inits.push([
                                    [name, ": "],
                                    [dynamic, ","],
                                ]);
                            } else {
                                const expression = this.fromDynamic(
                                    p.type,
                                    dynamic,
                                    p.isOptional,
                                );
                                inits.push([
                                    [name, ": "],
                                    [expression, ","],
                                ]);
                            }
                        },
                    );
                    this.emitTable(inits);
                });
                this.emitLine(")");
            });

            this.ensureBlankLine();
            this.emitBlock("def self.from_json!(json)", () => {
                this.emitLine("from_dynamic!(JSON.parse(json))");
            });

            this.ensureBlankLine();
            this.emitBlock(["def to_dynamic"], () => {
                this.emitLine("{");
                this.indent(() => {
                    const inits: Sourcelike[][] = [];
                    this.forEachClassProperty(
                        c,
                        "none",
                        (name, jsonName, p) => {
                            const expression = this.toDynamic(
                                p.type,
                                name,
                                p.isOptional,
                            );
                            inits.push([
                                [`"${stringEscape(jsonName)}"`],
                                [" => ", expression, ","],
                            ]);
                        },
                    );
                    this.emitTable(inits);
                });
                this.emitLine("}");
            });
            this.ensureBlankLine();
            this.emitBlock("def to_json(options = nil)", () => {
                this.emitLine("JSON.generate(to_dynamic, options)");
            });
        });
    }

    private emitEnum(e: EnumType, enumName: Name): void {
        this.emitDescription(this.descriptionForType(e));
        this.emitBlock(["module ", enumName], () => {
            const table: Sourcelike[][] = [];
            this.forEachEnumCase(e, "none", (name, json) => {
                table.push([[name], [` = "${stringEscape(json)}"`]]);
            });
            this.emitTable(table);
        });
    }

    private emitUnion(u: UnionType, unionName: Name): void {
        this.emitDescription(this.descriptionForType(u));
        this.emitBlock(["class ", unionName, " < Dry::Struct"], () => {
            const table: Sourcelike[][] = [];
            this.forEachUnionMember(
                u,
                u.getChildren(),
                "none",
                null,
                (name, t) => {
                    table.push([
                        ["attribute :", name, ", "],
                        [this.dryType(t, true)],
                    ]);
                },
            );
            this.emitTable(table);

            if (this._options.justTypes) {
                return;
            }

            this.ensureBlankLine();
            const [maybeNull, nonNulls] = removeNullFromUnion(u, false);
            this.emitBlock("def self.from_dynamic!(d)", () => {
                const memberNames = Array.from(u.getChildren()).map((member) =>
                    this.nameForUnionMember(u, member),
                );
                const discriminated = discriminatedUnionForType(u);
                if (discriminated !== undefined) {
                    const { property, values } = discriminated;
                    this.emitLine("d = Types::Hash[d]");
                    this.emitLine('case d["', stringEscape(property), '"]');
                    values.forEach((value, o) => {
                        const name = this.nameForUnionMember(u, o);
                        this.emitLine('when "', stringEscape(value), '"');
                        this.indent(() => {
                            this.emitLine(
                                "return new(",
                                name,
                                ": ",
                                this.fromDynamic(o, "d"),
                                memberNames
                                    .filter((n) => n !== name)
                                    .map((n) => [", ", n, ": nil"]),
                                ")",
                            );
                        });
                    });
                    this.emitLine("end");
                    this.emitLine('raise "Invalid union"');
                    return;
                }

                this.forEachUnionMember(
                    u,
                    u.getChildren(),
                    "none",
                    null,
                    (name, t) => {
                        const nilMembers = memberNames
                            .filter((n) => n !== name)
                            .map((memberName) => [", ", memberName, ": nil"]);
                        if (this.propertyTypeMarshalsImplicitlyFromDynamic(t)) {
                            this.emitBlock(
                                [
                                    "if schema.key(:",
                                    name,
                                    ").type.right.valid? d",
                                ],
                                () => {
                                    this.emitLine(
                                        "return new(",
                                        name,
                                        ": d",
                                        nilMembers,
                                        ")",
                                    );
                                },
                            );
                        } else {
                            this.emitLine("begin");
                            this.indent(() => {
                                this.emitLine(
                                    "value = ",
                                    this.fromDynamic(t, "d"),
                                );
                                this.emitBlock(
                                    [
                                        "if schema.key(:",
                                        name,
                                        ").type.right.valid? value",
                                    ],
                                    () => {
                                        this.emitLine(
                                            "return new(",
                                            name,
                                            ": value",
                                            nilMembers,
                                            ")",
                                        );
                                    },
                                );
                            });
                            this.emitLine("rescue");
                            this.emitLine("end");
                        }
                    },
                );
                this.emitLine('raise "Invalid union"');
            });

            this.ensureBlankLine();
            this.emitBlock("def self.from_json!(json)", () => {
                this.emitLine("from_dynamic!(JSON.parse(json))");
            });

            this.ensureBlankLine();
            this.emitBlock("def to_dynamic", () => {
                let first = true;
                this.forEachUnionMember(
                    u,
                    nonNulls,
                    "none",
                    null,
                    (name, t) => {
                        this.emitLine(
                            first ? "if" : "elsif",
                            " ",
                            name,
                            " != nil",
                        );
                        this.indent(() => {
                            this.emitLine(this.toDynamic(t, name));
                        });
                        first = false;
                    },
                );
                if (maybeNull !== null) {
                    this.emitLine("else");
                    this.indent(() => {
                        this.emitLine("nil");
                    });
                }

                this.emitLine("end");
            });

            this.ensureBlankLine();
            this.emitBlock("def to_json(options = nil)", () => {
                this.emitLine("JSON.generate(to_dynamic, options)");
            });
        });
    }

    private emitTypesModule(): void {
        this.emitBlock(["module Types"], () => {
            this.emitLine("include Dry.Types(default: :nominal)");

            const declarations: Sourcelike[][] = [];

            if (this._options.strictness !== Strictness.None) {
                let has = {
                    int: false,
                    nil: false,
                    bool: false,
                    hash: false,
                    string: false,
                    double: false,
                };
                this.forEachType((t) => {
                    has = {
                        int: has.int || t.kind === "integer",
                        nil: has.nil || t.kind === "null",
                        bool: has.bool || t.kind === "bool",
                        hash:
                            has.hash || t.kind === "map" || t.kind === "class",
                        string:
                            has.string ||
                            t.kind === "enum" ||
                            isPrimitiveStringTypeKind(t.kind),
                        double: has.double || t.kind === "double",
                    };
                });
                if (has.int)
                    declarations.push([
                        ["Integer"],
                        [` = ${this._options.strictness}Integer`],
                    ]);
                if (this._options.strictness === Strictness.Strict && has.nil)
                    declarations.push([
                        ["Nil"],
                        [` = ${this._options.strictness}Nil`],
                    ]);

                if (has.bool)
                    declarations.push([
                        ["Bool"],
                        [` = ${this._options.strictness}Bool`],
                    ]);
                if (has.hash)
                    declarations.push([
                        ["Hash"],
                        [` = ${this._options.strictness}Hash`],
                    ]);
                if (has.string)
                    declarations.push([
                        ["String"],
                        [` = ${this._options.strictness}String`],
                    ]);
                if (has.double)
                    declarations.push([
                        ["Double"],
                        [
                            ` = ${this._options.strictness}Float | ${this._options.strictness}Integer`,
                        ],
                    ]);
            }

            this.forEachEnum("none", (enumType, enumName) => {
                const cases: Sourcelike[][] = [];
                this.forEachEnumCase(enumType, "none", (_name, json) => {
                    cases.push([
                        cases.length === 0 ? "" : ", ",
                        `"${stringEscape(json)}"`,
                    ]);
                });
                declarations.push([
                    [enumName],
                    [
                        " = ",
                        this._options.strictness,
                        "String.enum(",
                        ...cases,
                        ")",
                    ],
                ]);
            });

            if (declarations.length > 0) {
                this.ensureBlankLine();
                this.emitTable(declarations);
            }
        });
    }

    protected emitSourceStructure(): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
        } else if (!this._options.justTypes) {
            this.emitLine(
                "# This code may look unusually verbose for Ruby (and it is), but",
            );
            this.emitLine(
                "# it performs some subtle and complex validation of JSON data.",
            );
            this.emitLine("#");
            this.emitLine(
                "# To parse this JSON, add 'dry-struct' and 'dry-types' gems, then do:",
            );
            this.emitLine("#");
            this.forEachTopLevel("none", (topLevel, name) => {
                const variable = modifySource(snakeCase, name);
                this.emitLine(
                    "#   ",
                    variable,
                    " = ",
                    name,
                    ".from_json! ",
                    this.jsonSample(topLevel),
                );
                this.emitLine("#   puts ", this.exampleUse(topLevel, variable));
                this.emitLine("#");
            });
            this.emitLine(
                "# If from_json! succeeds, the value returned matches the schema.",
            );
        }

        this.ensureBlankLine();

        this.emitLine("require 'json'");
        this.emitLine("require 'dry-types'");
        this.emitLine("require 'dry-struct'");

        this.ensureBlankLine();

        this.emitModule(() => {
            this.emitTypesModule();

            this.forEachDeclaration("leading-and-interposing", (decl) => {
                if (decl.kind === "forward") {
                    this.emitCommentLines(["(forward declaration)"]);
                    this.emitModule(() => {
                        this.emitLine(
                            "class ",
                            this.nameForNamedType(decl.type),
                            " < Dry::Struct; end",
                        );
                    });
                }
            });

            this.forEachNamedType(
                "leading-and-interposing",
                (c: ClassType, n: Name) => this.emitClass(c, n),
                (e, n) => this.emitEnum(e, n),
                (u, n) => this.emitUnion(u, n),
            );

            if (!this._options.justTypes) {
                this.forEachTopLevel(
                    "leading-and-interposing",
                    (topLevel, name) => {
                        const self = modifySource(snakeCase, name);

                        // The json gem defines to_json on maps and primitives, so we only need to supply
                        // it for arrays.
                        const needsToJsonDefined =
                            topLevel instanceof ArrayType &&
                            !this.marshalsImplicitlyToDynamic(topLevel);

                        const classDeclaration = (): void => {
                            this.emitBlock(["class ", name], () => {
                                this.emitBlock(
                                    ["def self.from_json!(json)"],
                                    () => {
                                        if (needsToJsonDefined) {
                                            this.emitLine(
                                                self,
                                                " = ",
                                                this.fromDynamic(
                                                    topLevel,
                                                    "JSON.parse(json, quirks_mode: true)",
                                                ),
                                            );
                                            this.emitBlock(
                                                [
                                                    self,
                                                    ".define_singleton_method(:to_json) do",
                                                ],
                                                () => {
                                                    this.emitLine(
                                                        "JSON.generate(",
                                                        this.toDynamic(
                                                            topLevel,
                                                            "self",
                                                        ),
                                                        ")",
                                                    );
                                                },
                                            );
                                            this.emitLine(self);
                                        } else {
                                            this.emitLine(
                                                this.fromDynamic(
                                                    topLevel,
                                                    "JSON.parse(json, quirks_mode: true)",
                                                ),
                                            );
                                        }
                                    },
                                );
                            });
                        };

                        this.emitModule(() => {
                            classDeclaration();
                        });
                    },
                    (t) => this.namedTypeToNameForTopLevel(t) === undefined,
                );
            }
        });
    }
}
