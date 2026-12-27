import { modifySource } from "../../Source.js";
import { arrayIntercalate } from "collection-utils";

import {
    minMaxItemsForType,
    minMaxLengthForType,
    minMaxValueForType,
    patternForType,
} from "../../attributes/Constraints.js";
import { ConvenienceRenderer } from "../../ConvenienceRenderer.js";
import { type Name, type Namer, funPrefixNamer } from "../../Naming.js";
import type { RenderContext } from "../../Renderer.js";
import type { OptionValues } from "../../RendererOptions/index.js";
import type { Sourcelike } from "../../Source.js";
import { AcronymStyleOptions, acronymStyle } from "../../support/Acronyms.js";
import {
    camelCase,
    allLowerWordStyle,
    capitalize,
    combineWords,
    firstUpperWordStyle,
    isLetterOrUnderscore,
    splitIntoWords,
    stringEscape,
    utf16StringEscape,
} from "../../support/Strings.js";
import { panic } from "../../support/Support.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import {
    ArrayType,
    type ClassProperty,
    EnumType,
    MapType,
    type ObjectType,
    type Type,
    UnionType,
} from "../../Type/index.js";
import { matchType } from "../../Type/TypeUtils.js";
import { legalizeName } from "../JavaScript/utils.js";

import type { typeScriptEffectSchemaOptions } from "./language.js";

export class TypeScriptEffectSchemaRenderer extends ConvenienceRenderer {
    private readonly emittedObjects = new Set<Name>();

    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<
            typeof typeScriptEffectSchemaOptions
        >,
    ) {
        super(targetLanguage, renderContext);
    }

    protected forbiddenNamesForGlobalNamespace(): string[] {
        return [
            "S",
            "Class",
            "Date",
            "Object",
            "String",
            "Array",
            "JSON",
            "Error",
            "RegExp",
            "SchemaTransformation",
        ];
    }

    protected nameStyle(original: string, upper: boolean): string {
        const acronyms = acronymStyle(AcronymStyleOptions.Camel);
        const words = splitIntoWords(original);
        return combineWords(
            words,
            legalizeName,
            upper ? firstUpperWordStyle : allLowerWordStyle,
            firstUpperWordStyle,
            upper ? (s): string => capitalize(acronyms(s)) : allLowerWordStyle,
            acronyms,
            "",
            isLetterOrUnderscore,
        );
    }

    protected makeNamedTypeNamer(): Namer {
        return funPrefixNamer("types", (s) => this.nameStyle(s, true));
    }

    protected makeUnionMemberNamer(): Namer {
        return funPrefixNamer("properties", (s) => this.nameStyle(s, true));
    }

    protected namerForObjectProperty(): Namer {
        return funPrefixNamer("properties", (s) => this.nameStyle(s, true));
    }

    protected makeEnumCaseNamer(): Namer {
        return funPrefixNamer("enum-cases", (s) => this.nameStyle(s, false));
    }

    private importStatement(
        lhs: Sourcelike,
        moduleName: Sourcelike,
    ): Sourcelike {
        return ["import ", lhs, " from ", moduleName, ";"];
    }

    protected emitImports(): void {
        this.ensureBlankLine();
        this.emitLine(this.importStatement("* as S", '"effect/Schema"'));
        if (this.isVersion4 && this.needsTransformation()) {
            this.emitLine(
                this.importStatement(
                    "* as SchemaTransformation",
                    '"effect/SchemaTransformation"',
                ),
            );
        }
    }

    private get isVersion4(): boolean {
        return this._options.effectVersion === 4;
    }

    /** Whether strings in the union are read as its booleans or integers. */
    private coercesStrings(types: readonly Type[]): boolean {
        return types.some(
            (type) => type.kind === "bool" || type.kind === "integer",
        );
    }

    private needsTransformation(): boolean {
        return [...this.typeGraph.allTypesUnordered()].some((t) => {
            if (!(t instanceof UnionType)) return false;
            const types = [...t.getChildren()];
            return (
                this.coercesStrings(types) &&
                types.some(
                    (type) =>
                        type.kind === "bool-string" ||
                        type.kind === "integer-string",
                )
            );
        });
    }

    /** A filter from Effect's Schema module, attached to a schema. */
    private filter(name: string, ...args: Sourcelike[]): Sourcelike {
        const version4Names: Record<string, string> = {
            filter: "makeFilter",
            greaterThanOrEqualTo: "isGreaterThanOrEqualTo",
            lessThanOrEqualTo: "isLessThanOrEqualTo",
            maxItems: "isMaxLength",
            minItems: "isMinLength",
            pattern: "isPattern",
        };
        return this.isVersion4
            ? [".check(S.", version4Names[name], "(", ...args, "))"]
            : [".pipe(S.", name, "(", ...args, "))"];
    }

    private literals(values: readonly string[]): Sourcelike {
        const list = values.join(", ");
        return this.isVersion4 ? `S.Literals([${list}])` : `S.Literal(${list})`;
    }

    private typeMapTypeForProperty(p: ClassProperty): Sourcelike {
        if (!p.isOptional) {
            return this.typeMapTypeFor(p.type);
        }

        return ["S.optional(", this.typeMapTypeFor(p.type), ")"];
    }

    private typeMapTypeFor(
        t: Type,
        required = true,
        coerceStrings = false,
    ): Sourcelike {
        if (t.kind === "class" || t.kind === "object" || t.kind === "enum") {
            const name = this.nameForNamedType(t);
            if (this.emittedObjects.has(name)) {
                return [name];
            }

            if (t.kind === "enum") {
                return ["S.suspend(() => ", name, ")"];
            }

            // TypeScript can't infer the type of a class that refers to
            // itself.
            const schemaType = this.isVersion4 ? "S.Codec" : "S.Schema";
            return [
                "S.suspend((): ",
                schemaType,
                "<",
                name,
                "> => ",
                name,
                ")",
            ];
        }

        const match = matchType<Sourcelike>(
            t,
            (_anyType) => "S.Any",
            (_nullType) => "S.Null",
            (_boolType) => "S.Boolean",
            (integerType) => this.numberSchema(integerType, "S.Int"),
            (doubleType) => this.numberSchema(doubleType, "S.Number"),
            (stringType) => this.stringSchema(stringType),
            (arrayType) => {
                const [minItems, maxItems] =
                    minMaxItemsForType(arrayType) ?? [];
                const schema: Sourcelike[] = [
                    "S.Array(",
                    this.typeMapTypeFor(arrayType.items, false),
                    ")",
                ];
                if (minItems !== undefined && minItems > 0) {
                    schema.push(this.filter("minItems", minItems.toString()));
                }
                if (maxItems !== undefined) {
                    schema.push(this.filter("maxItems", maxItems.toString()));
                }
                return schema;
            },
            (_classType) => panic("Should already be handled."),
            (_mapType) => [
                this.isVersion4
                    ? "S.Record(S.String, "
                    : "S.Record({ key: S.String, value: ",
                this.typeMapTypeFor(_mapType.values, false),
                this.isVersion4 ? ")" : "})",
            ],
            (_enumType) => panic("Should already be handled."),
            (unionType) => {
                const types = Array.from(unionType.getChildren());
                const coerce = this.coercesStrings(types);
                const rank = (type: Type): number =>
                    type.kind === "class" || type.kind === "object" ? 1 : 0;
                types.sort((a, b) => rank(a) - rank(b));
                const children: Sourcelike[] = [];
                let nullable = false;
                for (const type of types) {
                    if (type.kind === "null") {
                        nullable = true;
                    } else {
                        children.push(this.typeMapTypeFor(type, false, coerce));
                    }
                }

                if (nullable && children.length === 1) {
                    return ["S.NullOr(", children[0], ")"];
                }

                return [
                    this.isVersion4 ? "S.Union([" : "S.Union(",
                    ...arrayIntercalate(", ", children),
                    nullable ? ", S.Null" : "",
                    this.isVersion4 ? "])" : ")",
                ];
            },
            (_transformedStringType) => {
                switch (_transformedStringType.kind) {
                    case "uuid":
                        // Version 4's `isUUID` is stricter than version 3's
                        // `UUID`.
                        return this.isVersion4
                            ? "S.String.check(S.isGUID())"
                            : "S.UUID";
                    case "bool-string":
                        return this.boolStringSchema(coerceStrings);
                    case "date":
                        return this.patternSchema("/^\\d{4}-\\d{2}-\\d{2}$/");
                    case "time":
                        return this.patternSchema(
                            "/^\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})$/",
                        );
                    case "date-time":
                        return this.patternSchema(
                            "/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})$/",
                        );
                    case "integer-string":
                        return this.integerStringSchema(coerceStrings);
                    default:
                        return "S.String";
                }
            },
        );

        if (required) {
            return [match];
        }

        return match;
    }

    private patternSchema(pattern: string): Sourcelike {
        return ["S.String", this.filter("pattern", pattern)];
    }

    private boolStringSchema(coerce: boolean): Sourcelike {
        const literals = this.literals(['"true"', '"false"']);
        if (!coerce) return literals;
        const functions =
            'decode: (value) => value === "true", encode: (value) => value ? "true" : "false"';
        return this.isVersion4
            ? [
                  literals,
                  ".pipe(S.decodeTo(S.Boolean, SchemaTransformation.transform({ ",
                  functions,
                  " })))",
              ]
            : [
                  "S.transform(",
                  literals,
                  ", S.Boolean, { strict: true, ",
                  functions,
                  " })",
              ];
    }

    private integerStringSchema(coerce: boolean): Sourcelike {
        const digits = this.patternSchema("/^-?\\d+$/");
        if (!coerce) return digits;
        return this.isVersion4
            ? [
                  digits,
                  ".pipe(S.decodeTo(S.Int, SchemaTransformation.numberFromString))",
              ]
            : "S.NumberFromString.pipe(S.int())";
    }

    private stringSchema(t: Type): Sourcelike {
        const [min, max] = minMaxLengthForType(t) ?? [];
        const pattern = patternForType(t);
        const schema: Sourcelike[] = ["S.String"];
        if (min !== undefined)
            schema.push(
                this.filter(
                    "filter",
                    `value => Array.from(value).length >= ${min}`,
                ),
            );
        if (max !== undefined)
            schema.push(
                this.filter(
                    "filter",
                    `value => Array.from(value).length <= ${max}`,
                ),
            );
        if (pattern !== undefined)
            schema.push(
                this.filter(
                    "pattern",
                    `new RegExp(${JSON.stringify(pattern)})`,
                ),
            );
        return schema;
    }

    private numberSchema(t: Type, base: string): Sourcelike {
        const [min, max] = minMaxValueForType(t) ?? [];
        const schema: Sourcelike[] = [base];
        if (min !== undefined)
            schema.push(this.filter("greaterThanOrEqualTo", min.toString()));
        if (max !== undefined)
            schema.push(this.filter("lessThanOrEqualTo", max.toString()));
        return schema;
    }

    private emitObject(name: Name, t: ObjectType): void {
        const isEmpty = t.getProperties().size === 0;
        this.ensureBlankLine();
        this.emitLine(
            "\nexport class ",
            name,
            " extends S.Class<",
            name,
            '>("',
            name,
            '")(',
            isEmpty
                ? [
                      "S.Struct({})",
                      this.filter(
                          "filter",
                          'value => typeof value === "object" && value !== null && !Array.isArray(value)',
                      ),
                  ]
                : "{",
        );
        this.indent(() => {
            this.forEachClassProperty(t, "none", (_, jsonName, property) => {
                // A plain "__proto__" key would set the prototype instead of
                // defining a property, so emit it as a computed key.
                this.emitLine(
                    jsonName === "__proto__"
                        ? '["__proto__"]'
                        : `"${utf16StringEscape(jsonName)}"`,
                    ": ",
                    this.typeMapTypeForProperty(property),
                    ",",
                );
            });
        });
        this.emitLine(isEmpty ? ") {}" : "}) {}");
        if (!this.isVersion4 && t.getProperties().has("toString")) {
            this.emitLine(
                "Object.defineProperty(",
                name,
                '.prototype, "toString", { writable: true });',
            );
        }
        this.emittedObjects.add(name);
    }

    private emitEnum(e: EnumType, enumName: Name): void {
        this.emittedObjects.add(enumName);
        this.ensureBlankLine();
        this.emitDescription(this.descriptionForType(e));
        this.emitLine(
            "\nexport const ",
            enumName,
            " = ",
            this.isVersion4 ? "S.Literals([" : "S.Literal(",
        );
        this.indent(() =>
            this.forEachEnumCase(e, "none", (_, jsonName) => {
                this.emitLine('"', stringEscape(jsonName), '",');
            }),
        );
        this.emitLine(this.isVersion4 ? "]);" : ");");
        if (!this._options.justSchema) {
            this.emitLine(
                "export type ",
                enumName,
                " = S.Schema.Type<typeof ",
                enumName,
                ">;",
            );
        }
    }

    protected walkObjectNames(objectType: ObjectType): Name[] {
        const names: Name[] = [];
        const visited = new Set<Type>();

        const recurse = (type: Type): void => {
            if (visited.has(type)) return;
            visited.add(type);
            if (type.kind === "object" || type.kind === "class") {
                names.push(this.nameForNamedType(type));
                this.forEachClassProperty(
                    type as ObjectType,
                    "none",
                    (_, __, prop) => {
                        recurse(prop.type);
                    },
                );
            } else if (type instanceof ArrayType) {
                recurse(type.items);
            } else if (type instanceof MapType) {
                recurse(type.values);
            } else if (type instanceof EnumType) {
                for (const t of type.getChildren()) {
                    recurse(t);
                }
            }
        };

        this.forEachClassProperty(objectType, "none", (_, __, prop) => {
            recurse(prop.type);
        });

        return names;
    }

    protected emitSchemas(): void {
        this.ensureBlankLine();

        this.forEachEnum(
            "leading-and-interposing",
            (u: EnumType, enumName: Name) => {
                this.emitEnum(u, enumName);
            },
        );

        const order: number[] = [];
        const mapKey: Name[] = [];
        const mapValue: ObjectType[] = [];
        this.forEachObject("none", (type: ObjectType, name: Name) => {
            mapKey.push(name);
            mapValue.push(type);
        });

        mapKey.forEach((_, index) => {
            // assume first
            let ordinal = 0;

            // pull out all names
            const source = mapValue[index];
            const names = this.walkObjectNames(source);

            // must be behind all these names
            names.forEach((name) => {
                const depName = name;

                // find this name's ordinal, if it has already been added
                order.forEach((orderItem) => {
                    const depIndex = orderItem;
                    if (mapKey[depIndex] === depName) {
                        // this is the index of the dependency, so make sure we come after it
                        ordinal = Math.max(ordinal, depIndex + 1);
                    }
                });
            });

            // insert index
            order.splice(ordinal, 0, index);
        });

        // now emit ordered source
        order.forEach((i) => {
            this.emitTypeBlock(mapValue[i], () =>
                this.emitGatheredSource(
                    this.gatherSource(() => {
                        this.emitObject(mapKey[i], mapValue[i]);
                    }),
                ),
            );
        });

        this.forEachTopLevel("none", (type, name) => {
            if (["class", "object", "enum"].includes(type.kind)) return;

            this.ensureBlankLine();
            const schema = this.typeMapTypeFor(type);
            this.emitLine(["export const ", name, " = ", schema, ";"]);
            if (!this._options.justSchema) {
                const typeOf = " = S.Schema.Type<typeof ";
                this.emitLine(["export type ", name, typeOf, name, ">;"]);
            }
        });
    }

    protected emitSourceStructure(): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
        } else {
            this.emitUsageGuide(
                this.topLevelExamples((_t, name) => {
                    const variable = modifySource(camelCase, name);
                    return [
                        [
                            "const ",
                            variable,
                            " = ",
                            "S.decodeUnknownSync(",
                            name,
                            ")(JSON.parse(json));",
                        ],
                        ["const json = JSON.stringify(", variable, ");"],
                    ];
                }),
                ["effect"],
            );
        }

        this.emitImports();
        this.emitSchemas();
    }
}
