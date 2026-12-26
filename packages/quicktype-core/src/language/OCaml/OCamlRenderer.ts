import {
    anyTypeIssueAnnotation,
    nullTypeIssueAnnotation,
} from "../../Annotation.js";
import { ConvenienceRenderer } from "../../ConvenienceRenderer.js";
import type { Name, Namer } from "../../Naming.js";
import type { RenderContext } from "../../Renderer.js";
import type { OptionValues } from "../../RendererOptions/index.js";
import { type Sourcelike, maybeAnnotated } from "../../Source.js";
import type { CommentOptions } from "../../support/Comments.js";
import { defined } from "../../support/Support.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import {
    type ClassProperty,
    ClassType,
    type EnumType,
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

import type { ocamlOptions } from "./language.js";
import {
    constructorNamingFunction,
    escapeCommentLines,
    fieldNamingFunction,
    stringLiteral,
    typeNamingFunction,
} from "./utils.js";

function isOptional(t: Type): boolean {
    return t instanceof UnionType && removeNullFromUnion(t)[0] !== null;
}

function isEmptyClass(t: Type): boolean {
    return t instanceof ClassType && t.getProperties().size === 0;
}

/** Whether all values of the type have the same JSON. */
function isConstant(t: Type): boolean {
    return (
        t instanceof ClassType &&
        Array.from(t.getProperties().values()).every(
            (p) => !p.isOptional && p.type.kind === "null",
        )
    );
}

type FunctionPosition = "single" | "recursive" | "continuation";

export class OCamlRenderer extends ConvenienceRenderer {
    private _componentForType: ReadonlyMap<Type, ReadonlySet<Type>> | undefined;

    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<typeof ocamlOptions>,
    ) {
        super(targetLanguage, renderContext);
    }

    protected makeNamedTypeNamer(): Namer {
        return typeNamingFunction;
    }

    protected namerForObjectProperty(): Namer {
        return fieldNamingFunction;
    }

    protected makeUnionMemberNamer(): Namer {
        return constructorNamingFunction;
    }

    protected makeEnumCaseNamer(): Namer {
        return constructorNamingFunction;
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

    /** The comment starts on the same line as `code`, if there is any. */
    private emitCommentBlock(
        start: string,
        lines: Sourcelike[],
        code: Sourcelike = "",
    ): void {
        const text = escapeCommentLines(
            lines.map((line) => this.sourcelikeToString(line)),
        );
        const indentation = " ".repeat(start.length + 1);
        text.forEach((line, i) => {
            const prefix = i === 0 ? `${start} ` : indentation;
            const suffix = i === text.length - 1 ? " *)" : "";
            const comment = `${prefix}${line}${suffix}`.trimEnd();
            this.emitLine(i === 0 ? code : "", comment);
        });
    }

    protected emitCommentLines(
        lines: Sourcelike[],
        options?: CommentOptions,
    ): void {
        if (options === undefined) {
            this.emitCommentBlock("(*", lines);
        } else {
            super.emitCommentLines(lines, options);
        }
    }

    protected emitDescriptionBlock(lines: Sourcelike[]): void {
        this.emitCommentBlock("(**", lines);
    }

    /** Emits the declaration of a field or constructor. */
    private emitWithDescription(
        code: Sourcelike,
        description: Sourcelike[] | undefined,
    ): void {
        if (description === undefined) {
            this.emitLine(code);
        } else {
            this.emitCommentBlock("(**", description, [code, "  "]);
        }
    }

    /** The type without `option`, even if it can be `null`. */
    private nonNullType(t: Type, withIssues = false): Sourcelike {
        return matchType<Sourcelike>(
            t,
            (_anyType) =>
                maybeAnnotated(
                    withIssues,
                    anyTypeIssueAnnotation,
                    "Yojson.Safe.t",
                ),
            (_nullType) =>
                maybeAnnotated(withIssues, nullTypeIssueAnnotation, "unit"),
            (_boolType) => "bool",
            (_integerType) => "int",
            (_doubleType) => "float",
            (_stringType) => "string",
            (arrayType) => [
                this.ocamlType(arrayType.items, withIssues),
                this._options.useList ? " list" : " array",
            ],
            (classType) => this.nameForNamedType(classType),
            (mapType) => [
                "(string * ",
                this.ocamlType(mapType.values, withIssues),
                ") list",
            ],
            (enumType) => this.nameForNamedType(enumType),
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                return nullable !== null
                    ? this.nonNullType(nullable, withIssues)
                    : this.nameForNamedType(unionType);
            },
        );
    }

    private ocamlType(t: Type, withIssues = false): Sourcelike {
        const nonNullType = this.nonNullType(t, withIssues);
        return isOptional(t) ? [nonNullType, " option"] : nonNullType;
    }

    /** A function that converts from JSON, for use as an argument. */
    private reader(t: Type): Sourcelike {
        const nonNullReader = this.nonNullReader(t);
        return isOptional(t)
            ? ["(to_option ", nonNullReader, ")"]
            : nonNullReader;
    }

    private nonNullReader(t: Type): Sourcelike {
        return matchType<Sourcelike>(
            t,
            (_anyType) => "Fun.id",
            (_nullType) => "to_unit",
            (_boolType) => "to_bool",
            (_integerType) => "to_int",
            (_doubleType) => "to_float",
            (_stringType) => "to_string",
            (arrayType) => [
                this._options.useList ? "(convert_each " : "(to_array ",
                this.reader(arrayType.items),
                ")",
            ],
            (classType) => [this.nameForNamedType(classType), "_of_yojson"],
            (mapType) => ["(to_map ", this.reader(mapType.values), ")"],
            (enumType) => [this.nameForNamedType(enumType), "_of_yojson"],
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                return nullable !== null
                    ? this.nonNullReader(nullable)
                    : [this.nameForNamedType(unionType), "_of_yojson"];
            },
        );
    }

    /** A function that converts to JSON, for use as an argument. */
    private writer(t: Type): Sourcelike {
        if (t.kind === "any") return "Fun.id";
        if (!isOptional(t) && this.isDeclared(t)) {
            return [this.nameForNamedType(t), "_to_yojson"];
        }

        return ["(fun ", this.parameter(t), " -> ", this.write(t, "x"), ")"];
    }

    private parameter(t: Type): string {
        return t.kind === "null" ? "()" : "x";
    }

    /** Converts `value` to JSON. */
    private write(t: Type, value: Sourcelike): Sourcelike {
        if (!isOptional(t)) return this.writeNonNull(t, value);

        return [
            "Option.fold ~none:`Null ~some:",
            this.nonNullWriter(t),
            " ",
            value,
        ];
    }

    private nonNullWriter(t: Type): Sourcelike {
        if (t instanceof UnionType) {
            const nullable = nullableFromUnion(t);
            return nullable !== null
                ? this.writer(nullable)
                : [this.nameForNamedType(t), "_to_yojson"];
        }

        return this.writer(t);
    }

    private writeNonNull(t: Type, value: Sourcelike): Sourcelike {
        const writeNamed = (): Sourcelike => [
            this.nameForNamedType(t),
            "_to_yojson ",
            value,
        ];
        return matchType<Sourcelike>(
            t,
            (_anyType) => value,
            (_nullType) => "`Null",
            (_boolType) => ["`Bool ", value],
            (_integerType) => ["`Int ", value],
            (_doubleType) => ["`Float ", value],
            (_stringType) => ["`String ", value],
            (arrayType) => [
                "`List (List.map ",
                this.writer(arrayType.items),
                " ",
                this._options.useList ? value : ["(Array.to_list ", value, ")"],
                ")",
            ],
            (_classType) => writeNamed(),
            (mapType) => [
                "`Assoc (List.map (fun (key, ",
                this.parameter(mapType.values),
                ") -> (key, ",
                this.write(mapType.values, "x"),
                ")) ",
                value,
                ")",
            ],
            (_enumType) => writeNamed(),
            (_unionType) => writeNamed(),
        );
    }

    private emitFields(c: ClassType): void {
        this.indent(() =>
            this.forEachClassProperty(c, "none", (name, jsonName, p) => {
                const type =
                    p.isOptional || isOptional(p.type)
                        ? [this.nonNullType(p.type, true), " option"]
                        : this.ocamlType(p.type, true);
                this.emitWithDescription(
                    [name, " : ", type, ";"],
                    this.descriptionForClassProperty(c, jsonName),
                );
            }),
        );
    }

    private emitClass(c: ClassType, header: Sourcelike): void {
        this.emitDescription(this.descriptionForType(c));
        if (isEmptyClass(c)) {
            // Records must have at least one field.
            this.emitLine(header, " = unit");
            return;
        }

        this.emitLine(header, " = {");
        this.emitFields(c);
        this.emitLine("}");
    }

    private emitEnum(e: EnumType, header: Sourcelike): void {
        this.emitDescription(this.descriptionForType(e));
        this.emitLine(header, " =");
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

    private emitUnion(u: UnionType, header: Sourcelike): void {
        this.emitDescription(this.descriptionForType(u));
        this.emitLine(header, " =");
        this.indent(() =>
            this.forEachMember(u, (name, t) => {
                if (!this.isInlinedInUnion(t)) {
                    this.emitLine("| ", name, " of ", this.ocamlType(t, true));
                    return;
                }

                const description = this.descriptionForType(t);
                if (isEmptyClass(t)) {
                    this.emitWithDescription(["| ", name], description);
                } else {
                    this.emitLine("| ", name, " of {");
                    this.indent(() => {
                        this.emitFields(t as ClassType);
                        this.emitWithDescription("}", description);
                    });
                }
            }),
        );
    }

    private componentOf(t: Type): ReadonlySet<Type> {
        if (this._componentForType === undefined) {
            const componentForType = new Map<Type, ReadonlySet<Type>>();
            const components = this.typeGraph
                .makeGraph(false, (child) => child.getChildren())
                .stronglyConnectedComponents();
            for (const component of components.nodes) {
                for (const member of component) {
                    componentForType.set(member, component);
                }
            }

            this._componentForType = componentForType;
        }

        return defined(this._componentForType.get(t));
    }

    /** Calls `f` for each type that has its own declaration. */
    private forEachDeclaredType(
        f: (t: Type, name: Name, position: FunctionPosition) => void,
    ): void {
        let previous: ReadonlySet<Type> | undefined;
        const visit = (t: Type, name: Name): void => {
            if (this.isInlinedInUnion(t)) return;

            const component = this.componentOf(t);
            const isContinuation = component === previous;
            previous = component;
            if (isContinuation) {
                f(t, name, "continuation");
            } else {
                const isRecursive =
                    component.size > 1 || t.getChildren().has(t);
                f(t, name, isRecursive ? "recursive" : "single");
            }
        };

        this.forEachNamedType("leading-and-interposing", visit, visit, visit);
    }

    /**
     * Whether types that are declared together share the name of a field or
     * constructor. The compiler can warn about that.
     */
    private haveDuplicateNames(): boolean {
        let names = new Set<string>();
        let result = false;
        this.forEachDeclaredType((t, _, position) => {
            if (position !== "continuation") names = new Set();
            const add = (name: Name): void => {
                const s = this.sourcelikeToString(name);
                if (names.has(s)) result = true;
                names.add(s);
            };
            if (t instanceof ClassType) {
                this.forEachClassProperty(t, "none", add);
            } else if (t instanceof UnionType) {
                this.forEachMember(t, add);
            } else {
                this.forEachEnumCase(t as EnumType, "none", add);
            }
        });
        return result;
    }

    private emitTypes(): void {
        this.forEachDeclaredType((t, name, position) => {
            const header = [
                position === "continuation" ? "and " : "type ",
                name,
            ];
            if (t instanceof ClassType) {
                this.emitClass(t, header);
            } else if (t instanceof UnionType) {
                this.emitUnion(t, header);
            } else {
                this.emitEnum(t as EnumType, header);
            }
        });
        this.forEachAlias((t, name) => {
            this.emitDescription(this.descriptionForType(t));
            this.emitLine("type ", name, " = ", this.ocamlType(t));
        });
    }

    /** Calls `f` for each top-level type that isn't declared otherwise. */
    private forEachAlias(f: (t: Type, name: Name) => void): void {
        this.forEachTopLevel(
            "leading-and-interposing",
            f,
            (t) => this.namedTypeToNameForTopLevel(t) === undefined,
        );
    }

    private emitReadFields(c: ClassType, start: Sourcelike): void {
        const read = (jsonName: string, p: ClassProperty): Sourcelike => {
            const key = stringLiteral(jsonName);
            if (p.isOptional) {
                return [
                    "member ",
                    key,
                    " |> to_option ",
                    this.nonNullReader(p.type),
                ];
            }

            // `member` returns `Null for a missing property.
            const isNullValid = this.isNullValid(p.type);
            const json = [isNullValid ? "required " : "member ", key];
            return p.type.kind === "any"
                ? json
                : [json, " |> ", this.unparenthesized(this.reader(p.type))];
        };

        this.emitLine(start, "{");
        this.indent(() =>
            this.forEachClassProperty(c, "none", (name, jsonName, p) =>
                this.emitLine(name, " = json |> ", read(jsonName, p), ";"),
            ),
        );
        this.emitLine("}");
    }

    private isNullValid(t: Type): boolean {
        return t.kind === "any" || t.kind === "null" || isOptional(t);
    }

    private unparenthesized(source: Sourcelike): Sourcelike {
        return Array.isArray(source) && String(source[0]).startsWith("(")
            ? [String(source[0]).slice(1), ...source.slice(1, -1)]
            : source;
    }

    /** `tag` is the first property, if there is one. */
    private emitWriteFields(c: ClassType, tag?: Sourcelike): void {
        let haveOptional = false;
        this.forEachClassProperty(c, "none", (_name, _jsonName, p) => {
            haveOptional ||= p.isOptional;
        });

        const emitField = (field: Sourcelike): void =>
            this.emitLine(haveOptional ? ["Some ", field] : field, ";");
        const emitList = (): void => {
            this.emitLine("[");
            this.indent(() => {
                if (tag !== undefined) emitField(tag);
                this.forEachClassProperty(c, "none", (name, jsonName, p) => {
                    const key = stringLiteral(jsonName);
                    const value = ["value.", name];
                    if (!p.isOptional) {
                        emitField([
                            "(",
                            key,
                            ", ",
                            this.write(p.type, value),
                            ")",
                        ]);
                        return;
                    }

                    const type =
                        p.type instanceof UnionType
                            ? (nullableFromUnion(p.type) ?? p.type)
                            : p.type;
                    this.emitLine(
                        "Option.map (fun ",
                        this.parameter(type),
                        " -> (",
                        key,
                        ", ",
                        this.writeNonNull(type, "x"),
                        ")) ",
                        value,
                        ";",
                    );
                });
            });
            this.emitLine(haveOptional ? "])" : "]");
        };

        this.emitLine("`Assoc");
        this.indent(() => {
            if (haveOptional) {
                this.emitLine("(List.filter_map Fun.id");
                this.indent(emitList);
            } else {
                emitList();
            }
        });
    }

    private emitInvalid(name: Name): void {
        this.emitLine('| _ -> raise (Type_error ("Invalid ', name, '", json))');
    }

    private emitReadBody(t: Type, name: Name): void {
        if (t instanceof ClassType) {
            if (isEmptyClass(t)) this.emitLine("ignore (to_assoc json)");
            else this.emitReadFields(t, "");
        } else if (t instanceof UnionType) {
            this.emitReadUnion(t, name);
        } else {
            this.emitLine("match json with");
            this.forEachEnumCase(t as EnumType, "none", (caseName, jsonName) =>
                this.emitLine(
                    "| `String ",
                    stringLiteral(jsonName),
                    " -> ",
                    caseName,
                ),
            );
            this.emitInvalid(name);
        }
    }

    private emitReadUnion(u: UnionType, name: Name): void {
        const discriminated = discriminatedUnionForType(u);
        if (discriminated !== undefined) {
            const { property, values } = discriminated;
            this.emitLine(
                "match member ",
                stringLiteral(property),
                " json with",
            );
            this.forEachMember(u, (caseName, t) => {
                const value = defined(values.get(t as ClassType));
                const pattern = ["| `String ", stringLiteral(value), " ->"];
                if (!this.isInlinedInUnion(t)) {
                    this.emitLine(
                        pattern,
                        " ",
                        caseName,
                        " (",
                        this.reader(t),
                        " json)",
                    );
                } else if (isEmptyClass(t)) {
                    this.emitLine(pattern, " ", caseName);
                } else {
                    this.emitLine(pattern);
                    this.indent(() =>
                        this.indent(() =>
                            this.emitReadFields(t as ClassType, [
                                caseName,
                                " ",
                            ]),
                        ),
                    );
                }
            });
            this.emitInvalid(name);
            return;
        }

        const haveInteger = u.findMember("integer") !== undefined;
        const patternFor = (t: Type): string => {
            switch (t.kind) {
                case "bool":
                    return "`Bool _";
                case "integer":
                    return "`Int _";
                case "double":
                    return haveInteger
                        ? "`Intlit _ | `Float _"
                        : "`Int _ | `Intlit _ | `Float _";
                case "array":
                    return "`List _";
                case "class":
                case "map":
                    return "`Assoc _";
                default:
                    return "`String _";
            }
        };

        this.emitLine("match json with");
        this.forEachMember(u, (caseName, t) =>
            this.emitLine(
                "| ",
                patternFor(t),
                " -> ",
                caseName,
                " (",
                this.unparenthesized(this.reader(t)),
                // `convert_each f json`
                " json)",
            ),
        );
        this.emitInvalid(name);
    }

    private emitWriteBody(t: Type): void {
        if (t instanceof ClassType) {
            this.emitWriteFields(t);
            return;
        }

        this.emitLine("match value with");
        if (!(t instanceof UnionType)) {
            this.forEachEnumCase(t as EnumType, "none", (caseName, jsonName) =>
                this.emitLine(
                    "| ",
                    caseName,
                    " -> `String ",
                    stringLiteral(jsonName),
                ),
            );
            return;
        }

        const discriminated = discriminatedUnionForType(t);
        this.forEachMember(t, (caseName, member) => {
            if (discriminated === undefined || !this.isInlinedInUnion(member)) {
                this.emitLine(
                    "| ",
                    caseName,
                    " value -> ",
                    this.write(member, "value"),
                );
                return;
            }

            const c = member as ClassType;
            const value = defined(discriminated.values.get(c));
            const pattern = isConstant(c) ? " _" : " value";
            this.emitLine(
                "| ",
                caseName,
                isEmptyClass(c) ? "" : pattern,
                " ->",
            );
            this.indent(() =>
                this.indent(() =>
                    this.emitWriteFields(c, [
                        "(",
                        stringLiteral(discriminated.property),
                        ", `String ",
                        stringLiteral(value),
                        ")",
                    ]),
                ),
            );
        });
    }

    private emitFunctions(): void {
        const keywordFor = {
            single: "let ",
            recursive: "let rec ",
            continuation: "and ",
        };
        this.forEachDeclaredType((t, name, position) => {
            this.emitLine(
                keywordFor[position],
                name,
                "_of_yojson (json : Yojson.Safe.t) : ",
                name,
                " =",
            );
            this.indent(() => this.emitReadBody(t, name));
        });
        this.forEachAlias((t, name) =>
            this.emitLine(
                "let ",
                name,
                "_of_yojson (json : Yojson.Safe.t) : ",
                name,
                " = ",
                t.kind === "any"
                    ? "json"
                    : [this.unparenthesized(this.reader(t)), " json"],
            ),
        );

        this.forEachDeclaredType((t, name, position) => {
            this.emitLine(
                keywordFor[position],
                name,
                "_to_yojson (",
                isConstant(t) ? "_" : "value",
                " : ",
                name,
                ") : Yojson.Safe.t =",
            );
            this.indent(() => this.emitWriteBody(t));
        });
        this.forEachAlias((t, name) =>
            this.emitLine(
                "let ",
                name,
                "_to_yojson (",
                t.kind === "null" ? "()" : "value",
                " : ",
                name,
                ") : Yojson.Safe.t = ",
                this.write(t, "value"),
            ),
        );
    }

    private emitStringFunctions(): void {
        this.forEachTopLevel("leading-and-interposing", (t, name) => {
            const isAlias = this.namedTypeToNameForTopLevel(t) === undefined;
            const type = isAlias ? name : this.ocamlType(t);
            this.emitLine(
                "let ",
                name,
                "_of_string (json : string) : ",
                type,
                " =",
            );
            this.indent(() =>
                this.emitLine(
                    "Yojson.Safe.from_string json |> ",
                    isAlias
                        ? [name, "_of_yojson"]
                        : this.unparenthesized(this.reader(t)),
                ),
            );
            this.ensureBlankLine();
            this.emitLine(
                "let ",
                name,
                "_to_string (value : ",
                type,
                ") : string =",
            );
            this.indent(() =>
                this.emitLine(
                    "Yojson.Safe.to_string (",
                    isAlias
                        ? [name, "_to_yojson value"]
                        : this.write(t, "value"),
                    ")",
                ),
            );
        });
    }

    private emitHelpers(): void {
        const types = Array.from(this.typeGraph.allTypesUnordered());
        const kinds = new Set(types.map((t) => t.kind));
        if (types.every((t) => t.kind === "any")) return;

        this.ensureBlankLine();
        this.emitLine("open Yojson.Safe.Util");

        const needsRequired = types.some(
            (t) =>
                t instanceof ClassType &&
                Array.from(t.getProperties().values()).some(
                    (p) => !p.isOptional && this.isNullValid(p.type),
                ),
        );
        if (needsRequired) {
            this.ensureBlankLine();
            this.emitMultiline(`(* Unlike \`member\`, this fails if the property is missing. *)
let required name json =
    match List.assoc_opt name (to_assoc json) with
    | Some value -> value
    | None -> raise (Type_error ("Missing property " ^ name, json))`);
        }

        if (kinds.has("double")) {
            this.ensureBlankLine();
            this.emitMultiline(`(* Unlike Yojson's, this accepts whole numbers. *)
let to_float = function
    | \`Int i -> float_of_int i
    | \`Intlit s -> float_of_string s
    | json -> to_float json`);
        }

        const isNullAlone =
            types.some(
                (t) =>
                    !(t instanceof UnionType) &&
                    Array.from(t.getChildren()).some((c) => c.kind === "null"),
            ) ||
            Array.from(this.topLevels.values()).some((t) => t.kind === "null");
        if (isNullAlone) {
            this.ensureBlankLine();
            this.emitMultiline(`let to_unit = function
    | \`Null -> ()
    | json -> raise (Type_error ("Expected null", json))`);
        }

        if (kinds.has("array") && !this._options.useList) {
            this.ensureBlankLine();
            this.emitLine(
                "let to_array of_yojson json = Array.of_list (convert_each of_yojson json)",
            );
        }

        if (kinds.has("map")) {
            this.ensureBlankLine();
            this.emitMultiline(`let to_map of_yojson json =
    List.map (fun (key, value) -> (key, of_yojson value)) (to_assoc json)`);
        }
    }

    private emitUsage(): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
            return;
        }

        if (this._options.justTypes) return;

        const lines: Sourcelike[] = [
            "To parse and serialize JSON, with the yojson library:",
            "",
        ];
        this.forEachTopLevel("none", (_, name) => {
            lines.push(
                ["  let value = ", name, "_of_string json"],
                ["  let json = ", name, "_to_string value"],
            );
        });
        this.emitCommentLines(lines);
    }

    protected emitSourceStructure(): void {
        this.emitUsage();
        this.ensureBlankLine();
        if (this.haveDuplicateNames()) {
            this.emitLine(
                "(* Types that refer to each other have fields with the same name. *)",
            );
            this.emitLine('[@@@ocaml.warning "-30"]');
        }

        this.emitTypes();
        if (this._options.justTypes) return;

        this.emitHelpers();
        this.emitFunctions();
        this.emitStringFunctions();
    }
}
