import {
    anyTypeIssueAnnotation,
    nullTypeIssueAnnotation,
} from "../../Annotation.js";
import {
    ConvenienceRenderer,
    type ForbiddenWordsInfo,
} from "../../ConvenienceRenderer.js";
import { DependencyName, type Name, type Namer } from "../../Naming.js";
import type { RenderContext } from "../../Renderer.js";
import type { OptionValues } from "../../RendererOptions/index.js";
import { type Sourcelike, maybeAnnotated, modifySource } from "../../Source.js";
import { camelCase, stringEscape } from "../../support/Strings.js";
import { defined, panic } from "../../support/Support.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import {
    type ClassProperty,
    ClassType,
    EnumType,
    type Type,
    UnionType,
    discriminatedUnionForType,
} from "../../Type/index.js";
import {
    isNamedType,
    matchType,
    nullableFromUnion,
    removeNullFromUnion,
} from "../../Type/TypeUtils.js";

import {
    forbiddenCaseNames,
    forbiddenMemberNames,
    forbiddenTypeNames,
} from "./constants.js";
import type { fSharpOptions } from "./language.js";
import { namingFunction } from "./utils.js";

const stringKinds: readonly string[] = [
    // The order is from the most to the least specific.
    "uuid",
    "date",
    "date-time",
    "enum",
    "string",
];

function stringLiteral(s: string): string {
    return `"${stringEscape(s)}"`;
}

function isOptional(t: Type): boolean {
    return t instanceof UnionType && removeNullFromUnion(t)[0] !== null;
}

function isEmptyClass(t: Type): boolean {
    return t instanceof ClassType && t.getProperties().size === 0;
}

export class FSharpRenderer extends ConvenienceRenderer {
    private readonly _converterNames = new Map<Name, Name>();

    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<typeof fSharpOptions>,
    ) {
        super(targetLanguage, renderContext);
    }

    protected forbiddenNamesForGlobalNamespace(): readonly string[] {
        return forbiddenTypeNames;
    }

    protected forbiddenForObjectProperties(
        _c: ClassType,
        _className: Name,
    ): ForbiddenWordsInfo {
        return {
            names: [...forbiddenMemberNames],
            includeGlobalForbidden: false,
        };
    }

    protected forbiddenForEnumCases(
        _e: EnumType,
        _enumName: Name,
    ): ForbiddenWordsInfo {
        return {
            names: [...forbiddenCaseNames],
            includeGlobalForbidden: false,
        };
    }

    protected forbiddenForUnionMembers(
        _u: UnionType,
        _unionName: Name,
    ): ForbiddenWordsInfo {
        return {
            names: [...forbiddenCaseNames],
            includeGlobalForbidden: false,
        };
    }

    protected makeNamedTypeNamer(): Namer {
        return namingFunction;
    }

    protected namerForObjectProperty(): Namer {
        return namingFunction;
    }

    protected makeUnionMemberNamer(): Namer {
        return namingFunction;
    }

    protected makeEnumCaseNamer(): Namer {
        return namingFunction;
    }

    protected makeNamedTypeDependencyNames(
        t: Type,
        name: Name,
    ): DependencyName[] {
        if (!(t instanceof EnumType || t instanceof UnionType)) return [];

        const converterName = new DependencyName(
            namingFunction,
            name.order,
            (lookup) => `${lookup(name)}_converter`,
        );
        this._converterNames.set(name, converterName);
        return [converterName];
    }

    // A top-level type that is only an option needs an abbreviation.
    protected namedTypeToNameForTopLevel(t: Type): Type | undefined {
        return this.isDeclared(t) ? t : undefined;
    }

    private isDeclared(t: Type): boolean {
        return t instanceof UnionType ? this.unionNeedsName(t) : isNamedType(t);
    }

    protected get needsTypeDeclarationBeforeUse(): boolean {
        return true;
    }

    // Types that refer to each other are declared together, with `and`.
    protected canBeForwardDeclared(t: Type): boolean {
        return this.isDeclared(t);
    }

    protected get commentLineStart(): string {
        return "// ";
    }

    protected emitDescriptionBlock(lines: Sourcelike[]): void {
        const text = lines.map((line) => this.sourcelikeToString(line));
        if (!text.some((line) => /[&<>]/.test(line))) {
            this.emitCommentLines(text, { lineStart: "/// " });
            return;
        }

        // Without a tag, whether the compiler takes this to be XML depends on
        // the first character.
        this.emitCommentLines(
            text.map((line) =>
                line
                    .replace(/&/g, "&amp;")
                    .replace(/</g, "&lt;")
                    .replace(/>/g, "&gt;"),
            ),
            {
                lineStart: "/// ",
                beforeComment: "/// <summary>",
                afterComment: "/// </summary>",
            },
        );
    }

    /** The type without `option`, even if it can be `null`. */
    private nonNullType(t: Type, withIssues = false): Sourcelike {
        return matchType<Sourcelike>(
            t,
            (_anyType) =>
                maybeAnnotated(
                    withIssues,
                    anyTypeIssueAnnotation,
                    "JsonElement",
                ),
            (_nullType) =>
                maybeAnnotated(
                    withIssues,
                    nullTypeIssueAnnotation,
                    "JsonElement",
                ),
            (_boolType) => "bool",
            (_integerType) => "int64",
            (_doubleType) => "float",
            (_stringType) => "string",
            (arrayType) => [
                this.fSharpType(arrayType.items, withIssues),
                this._options.useList ? " list" : " array",
            ],
            (classType) => this.nameForNamedType(classType),
            (mapType) => [
                "Map<string, ",
                this.fSharpType(mapType.values, withIssues),
                ">",
            ],
            (enumType) => this.nameForNamedType(enumType),
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                return nullable !== null
                    ? this.nonNullType(nullable, withIssues)
                    : this.nameForNamedType(unionType);
            },
            (transformedStringType) => {
                switch (transformedStringType.kind) {
                    case "date":
                        return "DateOnly";
                    case "date-time":
                        return "DateTimeOffset";
                    case "uuid":
                        return "Guid";
                    default:
                        return panic(
                            `Transformed string type ${transformedStringType.kind} not supported`,
                        );
                }
            },
        );
    }

    private fSharpType(t: Type, withIssues = false): Sourcelike {
        const nonNullType = this.nonNullType(t, withIssues);
        return isOptional(t) ? [nonNullType, " option"] : nonNullType;
    }

    private propertyType(p: ClassProperty): Sourcelike {
        return p.isOptional || isOptional(p.type)
            ? [this.nonNullType(p.type, true), " option"]
            : this.fSharpType(p.type, true);
    }

    private emitTypeHeader(
        name: Name,
        isContinuation: boolean,
        attribute: string | undefined,
        rest: Sourcelike,
    ): void {
        if (isContinuation) {
            const inline = attribute === undefined ? "" : `[<${attribute}>] `;
            this.emitLine("and ", inline, name, rest);
            return;
        }

        if (attribute !== undefined) this.emitLine("[<", attribute, ">]");
        this.emitLine("type ", name, rest);
    }

    private emitClass(c: ClassType, name: Name, isContinuation: boolean): void {
        if (isEmptyClass(c)) {
            // The union has a case without fields for this.
            if (this.isInlinedInUnion(c)) return;

            // Records must have at least one field.
            this.emitDescription(this.descriptionForType(c));
            this.emitTypeHeader(name, isContinuation, undefined, "() =");
            this.indent(() => {
                this.emitLine("override _.Equals(other) = other :? ", name);
                this.emitLine("override _.GetHashCode() = 0");
            });
            return;
        }

        const { justTypes } = this._options;
        this.emitDescription(this.descriptionForType(c));
        this.emitTypeHeader(
            name,
            isContinuation,
            // System.Text.Json can only require properties it can set.
            justTypes ? undefined : "CLIMutable",
            " =",
        );
        this.indent(() => {
            this.emitLine("{");
            this.indent(() =>
                this.forEachClassProperty(
                    c,
                    justTypes ? "none" : "interposing",
                    (propertyName, jsonName, p) => {
                        this.emitDescription(
                            this.descriptionForClassProperty(c, jsonName),
                        );
                        if (!justTypes) {
                            this.emitLine(
                                "[<JsonPropertyName(",
                                stringLiteral(jsonName),
                                ")>]",
                            );
                            if (p.isOptional) {
                                this.emitLine(
                                    "[<JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)>]",
                                );
                            }
                        }

                        this.emitLine(propertyName, ": ", this.propertyType(p));
                    },
                ),
            );
            this.emitLine("}");
        });
    }

    private emitEnum(e: EnumType, name: Name, isContinuation: boolean): void {
        this.emitDescription(this.descriptionForType(e));
        this.emitTypeHeader(
            name,
            isContinuation,
            "RequireQualifiedAccess",
            " =",
        );
        this.indent(() =>
            this.forEachEnumCase(e, "none", (caseName) =>
                this.emitLine("| ", caseName),
            ),
        );
    }

    private forEachMember(
        u: UnionType,
        f: (name: Name, t: Type) => void,
    ): void {
        const [, nonNulls] = removeNullFromUnion(u);
        this.forEachUnionMember(u, nonNulls, "none", null, f);
    }

    /** Whether a union case has no fields, because its object is empty. */
    private isCaseWithoutFields(t: Type): boolean {
        return this.isInlinedInUnion(t) && isEmptyClass(t);
    }

    private emitUnion(u: UnionType, name: Name, isContinuation: boolean): void {
        this.emitDescription(this.descriptionForType(u));
        this.emitTypeHeader(
            name,
            isContinuation,
            "RequireQualifiedAccess",
            " =",
        );
        this.indent(() =>
            this.forEachMember(u, (caseName, t) => {
                if (this.isCaseWithoutFields(t)) {
                    this.emitDescription(this.descriptionForType(t));
                    this.emitLine("| ", caseName);
                } else {
                    this.emitLine(
                        "| ",
                        caseName,
                        " of ",
                        this.fSharpType(t, true),
                    );
                }
            }),
        );
    }

    private emitTypes(): void {
        const componentForType = new Map<Type, ReadonlySet<Type>>();
        const components = this.typeGraph
            .makeGraph(false, (t) => t.getChildren())
            .stronglyConnectedComponents();
        for (const component of components.nodes) {
            for (const t of component) componentForType.set(t, component);
        }

        let previous: ReadonlySet<Type> | undefined;
        const isContinuation = (t: Type): boolean => {
            const component = defined(componentForType.get(t));
            const result = component === previous;
            previous = component;
            return result;
        };

        this.forEachNamedType(
            "leading-and-interposing",
            (c: ClassType, name: Name) =>
                this.emitClass(c, name, isContinuation(c)),
            (e, name) => this.emitEnum(e, name, isContinuation(e)),
            (u, name) => this.emitUnion(u, name, isContinuation(u)),
        );

        this.forEachTopLevel(
            "leading-and-interposing",
            (t, name) => {
                this.emitDescription(this.descriptionForType(t));
                this.emitLine("type ", name, " = ", this.fSharpType(t));
            },
            (t) => this.namedTypeToNameForTopLevel(t) === undefined,
        );
    }

    private emitConverter(
        name: Name,
        emitRead: () => void,
        emitWrite: () => void,
    ): void {
        this.emitLine("type private ", this.converterName(name), "() =");
        this.indent(() => {
            this.emitLine("inherit JsonConverter<", name, ">()");
            this.ensureBlankLine();
            this.emitLine("override _.Read(reader, _, options) =");
            this.indent(emitRead);
            this.ensureBlankLine();
            this.emitLine("override _.Write(writer, value, options) =");
            this.indent(emitWrite);
        });
    }

    private converterName(name: Name): Name {
        return defined(this._converterNames.get(name));
    }

    private emitInvalid(name: Name): void {
        this.emitLine('| _ -> raise (JsonException "Invalid ', name, '")');
    }

    private emitEnumConverter(e: EnumType, name: Name): void {
        this.emitConverter(
            name,
            () => {
                this.emitLine("match reader.GetString() with");
                this.forEachEnumCase(e, "none", (caseName, jsonName) =>
                    this.emitLine(
                        "| ",
                        stringLiteral(jsonName),
                        " -> ",
                        name,
                        ".",
                        caseName,
                    ),
                );
                this.emitInvalid(name);
            },
            () => {
                this.emitLine("match value with");
                this.forEachEnumCase(e, "none", (caseName, jsonName) =>
                    this.emitLine(
                        "| ",
                        name,
                        ".",
                        caseName,
                        " -> writer.WriteStringValue ",
                        stringLiteral(jsonName),
                    ),
                );
            },
        );
    }

    private emitReadUnion(u: UnionType, name: Name): void {
        const members = new Map<string, [Name, Type]>();
        this.forEachMember(u, (caseName, t) => {
            const kind = t.kind === "class" ? "object" : t.kind;
            members.set(kind, [caseName, t]);
        });

        const read = ([caseName, t]: [Name, Type], source: string) => [
            name,
            ".",
            caseName,
            "(JsonSerializer.Deserialize<",
            this.fSharpType(t),
            ">(",
            source,
            ", options))",
        ];

        const emitCase = (
            tokenTypes: readonly string[],
            kind: string,
        ): void => {
            const member = members.get(kind);
            if (member === undefined) return;
            tokenTypes.forEach((tokenType, i) => {
                const isLast = i === tokenTypes.length - 1;
                this.emitLine(
                    "| JsonTokenType.",
                    tokenType,
                    isLast ? [" -> ", read(member, "&reader")] : "",
                );
            });
        };

        this.emitLine("match reader.TokenType with");
        emitCase(["True", "False"], "bool");

        const integer = members.get("integer");
        const double = members.get("double");
        if (integer !== undefined && double !== undefined) {
            this.emitLine("| JsonTokenType.Number ->");
            this.indent(() => {
                this.emitLine("match reader.TryGetInt64() with");
                this.emitLine(
                    "| true, integer -> ",
                    name,
                    ".",
                    integer[0],
                    " integer",
                );
                this.emitLine("| _ -> ", read(double, "&reader"));
            });
        } else {
            emitCase(["Number"], "integer");
            emitCase(["Number"], "double");
        }

        const strings = stringKinds.flatMap((kind) => {
            const member = members.get(kind);
            return member === undefined ? [] : [member];
        });
        if (strings.length === 1) {
            this.emitLine(
                "| JsonTokenType.String -> ",
                read(strings[0], "&reader"),
            );
        } else if (strings.length > 1) {
            const emitAttempts = (i: number): void => {
                if (i === strings.length - 1) {
                    this.emitLine(read(strings[i], "json"));
                    return;
                }

                this.emitLine("try");
                this.indent(() => this.emitLine(read(strings[i], "json")));
                this.emitLine("with :? JsonException ->");
                this.indent(() => emitAttempts(i + 1));
            };

            this.emitLine("| JsonTokenType.String ->");
            this.indent(() => {
                this.emitLine("let json = JsonElement.ParseValue(&reader)");
                this.ensureBlankLine();
                emitAttempts(0);
            });
        }

        emitCase(["StartArray"], "array");
        emitCase(["StartObject"], "object");
        emitCase(["StartObject"], "map");
        this.emitInvalid(name);
    }

    private emitUnionConverter(u: UnionType, name: Name): void {
        const discriminated = discriminatedUnionForType(u);

        const emitRead = (): void => {
            if (discriminated === undefined) {
                this.emitReadUnion(u, name);
                return;
            }

            const { property, values } = discriminated;
            this.emitLine("let json = JsonElement.ParseValue(&reader)");
            this.ensureBlankLine();
            this.emitLine(
                "match tryGetString ",
                stringLiteral(property),
                " json with",
            );
            this.forEachMember(u, (caseName, t) => {
                const value = defined(values.get(t as ClassType));
                this.emitLine(
                    "| Some ",
                    stringLiteral(value),
                    " -> ",
                    name,
                    ".",
                    caseName,
                    this.isCaseWithoutFields(t)
                        ? ""
                        : [
                              "(JsonSerializer.Deserialize<",
                              this.fSharpType(t),
                              ">(json, options))",
                          ],
                );
            });
            this.emitInvalid(name);
        };

        const emitWrite = (): void => {
            this.emitLine("match value with");
            this.forEachMember(u, (caseName, t) => {
                const pattern = ["| ", name, ".", caseName];
                if (discriminated?.isInlined !== true) {
                    this.emitLine(
                        ...pattern,
                        " value -> JsonSerializer.Serialize(writer, value, options)",
                    );
                    return;
                }

                const { property, values } = discriminated;
                const value = defined(values.get(t as ClassType));
                const isEmpty = this.isCaseWithoutFields(t);
                this.emitLine(
                    ...pattern,
                    isEmpty ? "" : " value",
                    " -> writeTagged writer ",
                    stringLiteral(property),
                    " ",
                    stringLiteral(value),
                    isEmpty ? " Map.empty<string, string>" : " value",
                    " options",
                );
            });
        };

        this.emitConverter(name, emitRead, emitWrite);
    }

    private emitConverterModule(): void {
        const discriminatedUnions = Array.from(this.namedUnions).flatMap(
            (u) => discriminatedUnionForType(u) ?? [],
        );

        this.emitLine("module Converter =");
        this.indent(() => {
            if (discriminatedUnions.length > 0) {
                this.emitMultiline(`let private tryGetString (name: string) (json: JsonElement) =
    if json.ValueKind <> JsonValueKind.Object then
        None
    else
        match json.TryGetProperty name with
        | true, value when value.ValueKind = JsonValueKind.String -> Some(value.GetString())
        | _ -> None`);
                this.ensureBlankLine();
            }

            if (discriminatedUnions.some((d) => d.isInlined)) {
                this.emitMultiline(`let private writeTagged (writer: Utf8JsonWriter) (name: string) (tag: string) value (options: JsonSerializerOptions) =
    writer.WriteStartObject()
    writer.WriteString(name, tag)

    for property in JsonSerializer.SerializeToElement(value, options).EnumerateObject() do
        property.WriteTo writer

    writer.WriteEndObject()`);
                this.ensureBlankLine();
            }

            this.forEachEnum("interposing", (e, name) =>
                this.emitEnumConverter(e, name),
            );
            if (this.haveEnums) this.ensureBlankLine();
            this.forEachUnion("interposing", (u, name) =>
                this.emitUnionConverter(u, name),
            );
            if (this.haveNamedUnions) this.ensureBlankLine();

            this.emitMultiline(`// By default, System.Text.Json allows properties to be missing or null.
let private checkProperty (property: JsonPropertyInfo) =
    let isOption =
        property.PropertyType.IsGenericType
        && property.PropertyType.GetGenericTypeDefinition() = typedefof<option<_>>

    property.IsRequired <- not (property.AttributeProvider.IsDefined(typeof<JsonIgnoreAttribute>, false))

    if not isOption then
        let set = property.Set

        property.Set <-
            fun object value ->
                if isNull value then
                    raise (JsonException $"Property {property.Name} is null")

                set.Invoke(object, value)`);
            this.ensureBlankLine();
            this.emitLine("let options =");
            this.indent(() => {
                this.emitMultiline(`let resolver = DefaultJsonTypeInfoResolver()
resolver.Modifiers.Add(fun info -> Seq.iter checkProperty info.Properties)
let options = JsonSerializerOptions(TypeInfoResolver = resolver)`);
                const emitAdd = (_: Type, name: Name): void =>
                    this.emitLine(
                        "options.Converters.Add(",
                        this.converterName(name),
                        "())",
                    );
                this.forEachEnum("none", emitAdd);
                this.forEachUnion("none", emitAdd);
                this.emitLine("options");
            });
        });
    }

    private emitTopLevelModule(t: Type, name: Name): void {
        const type =
            this.namedTypeToNameForTopLevel(t) === undefined
                ? name
                : this.fSharpType(t);
        this.emitLine("module ", name, " =");
        this.indent(() => {
            this.emitLine("let fromJson (json: string) : ", type, " =");
            this.indent(() =>
                this.emitLine(
                    "JsonSerializer.Deserialize<",
                    type,
                    ">(json, Converter.options)",
                ),
            );
            this.ensureBlankLine();
            this.emitLine("let toJson (value: ", type, ") : string =");
            this.indent(() =>
                this.emitLine(
                    "JsonSerializer.Serialize(value, Converter.options)",
                ),
            );
        });
    }

    private emitUsage(): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
            return;
        }

        if (this._options.justTypes) return;

        this.emitUsageGuide(
            this.topLevelExamples((_t, name) => {
                const variable = modifySource(camelCase, name);
                return [
                    ["let ", variable, " = ", name, ".fromJson json"],
                    ["let json = ", name, ".toJson ", variable],
                ];
            }),
        );
    }

    private emitOpens(): void {
        const kinds = new Set(
            Array.from(this.typeGraph.allTypesUnordered(), (t) => t.kind),
        );
        if (kinds.has("date") || kinds.has("date-time") || kinds.has("uuid")) {
            this.emitLine("open System");
        }

        const { justTypes } = this._options;
        if (!justTypes || kinds.has("any") || kinds.has("null")) {
            this.emitLine("open System.Text.Json");
        }

        if (!justTypes) {
            this.emitLine("open System.Text.Json.Serialization");
            this.emitLine("open System.Text.Json.Serialization.Metadata");
        }
    }

    protected emitSourceStructure(): void {
        this.emitUsage();
        this.ensureBlankLine();
        this.emitLine("namespace ", this._options.namespace);
        this.ensureBlankLine();
        this.emitOpens();
        this.emitTypes();
        if (this._options.justTypes) return;

        this.ensureBlankLine();
        this.emitConverterModule();
        this.forEachTopLevel("leading-and-interposing", (t, name) =>
            this.emitTopLevelModule(t, name),
        );
    }
}
