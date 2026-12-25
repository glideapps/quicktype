import {
    anyTypeIssueAnnotation,
    nullTypeIssueAnnotation,
} from "../../Annotation.js";
import {
    ConvenienceRenderer,
    type ForbiddenWordsInfo,
} from "../../ConvenienceRenderer.js";
import type { Name, Namer } from "../../Naming.js";
import type { RenderContext } from "../../Renderer.js";
import type { OptionValues } from "../../RendererOptions/index.js";
import { type Sourcelike, maybeAnnotated } from "../../Source.js";
import { defined, panic } from "../../support/Support.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import {
    ArrayType,
    type ClassProperty,
    ClassType,
    EnumType,
    MapType,
    type Type,
    UnionType,
} from "../../Type/index.js";
import {
    isNamedType,
    matchType,
    nullableFromUnion,
    removeNullFromUnion,
} from "../../Type/TypeUtils.js";

import {
    forbiddenFieldNames,
    forbiddenMemberNames,
    forbiddenTypeNames,
} from "./constants.js";
import type { leanOptions } from "./language.js";
import * as runtime from "./runtime.js";
import {
    memberNamingFunction,
    stringLiteral,
    typeNamingFunction,
} from "./utils.js";

const maxLineLength = 100;

/** Lean gives up on types with many more fields than this, unless told not to. */
const maxDefaultSize = 50;

interface NamedType {
    name: Name;
    type: Type;
}

/** Types that refer to each other, or one type that doesn't refer to itself. */
interface TypeGroup {
    /**
     * All types that are part of the recursion, also those without a name.
     * It's empty if there is none. Lean can only see that the conversions of
     * these types end if they call each other directly, so they can't go
     * through `JsonCodec`.
     */
    recursive: ReadonlySet<Type>;
    types: NamedType[];
}

interface Field {
    isNullable: boolean;
    isOptional: boolean;
    key: string;
    name: Name;
    type: Type;
}

function canBeNull(t: Type): boolean {
    return t instanceof UnionType && removeNullFromUnion(t)[0] !== null;
}

/** The constructor of `Lean.Json`, and its name in `Codec.Kind`. */
function jsonKind(t: Type): [string, string] {
    switch (t.kind) {
        case "bool":
            return ["bool", "boolean"];
        case "integer":
        case "double":
            return ["num", "number"];
        case "string":
        case "enum":
            return ["str", "string"];
        case "array":
            return ["arr", "array"];
        case "class":
        case "map":
            return ["obj", "object"];
        default:
            return panic(`Type ${t.kind} not supported in a union`);
    }
}

export class LeanRenderer extends ConvenienceRenderer {
    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<typeof leanOptions>,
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
            names: [...forbiddenFieldNames],
            includeGlobalForbidden: false,
        };
    }

    protected forbiddenForEnumCases(
        _e: EnumType,
        _enumName: Name,
    ): ForbiddenWordsInfo {
        return {
            names: [...forbiddenMemberNames],
            includeGlobalForbidden: false,
        };
    }

    protected forbiddenForUnionMembers(
        _u: UnionType,
        _unionName: Name,
    ): ForbiddenWordsInfo {
        return {
            names: [...forbiddenMemberNames],
            includeGlobalForbidden: false,
        };
    }

    protected makeNamedTypeNamer(): Namer {
        return typeNamingFunction;
    }

    protected namerForObjectProperty(): Namer {
        return memberNamingFunction;
    }

    protected makeUnionMemberNamer(): Namer {
        return memberNamingFunction;
    }

    protected makeEnumCaseNamer(): Namer {
        return memberNamingFunction;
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

    // Types that refer to each other are declared together, in `mutual`.
    protected canBeForwardDeclared(t: Type): boolean {
        return this.isDeclared(t);
    }

    protected get commentLineStart(): string {
        return "-- ";
    }

    protected emitDescriptionBlock(lines: Sourcelike[]): void {
        if (lines.length === 1) {
            this.emitCommentLines(lines, { lineStart: "/-- ", lineEnd: " -/" });
        } else {
            this.emitCommentLines(lines, {
                firstLineStart: "/-- ",
                lineStart: "",
                afterComment: "-/",
            });
        }
    }

    private emitCode(code: string): void {
        for (const line of code.split("\n")) this.emitLine(line);
    }

    /** The type without `Option`, even if it can be `null`. */
    private nonNullType(
        t: Type,
        isRecursive: boolean,
        withIssues = false,
    ): Sourcelike {
        const typeFor = (inner: Type): Sourcelike =>
            this.leanType(inner, isRecursive, withIssues);
        return matchType<Sourcelike>(
            t,
            (_anyType) =>
                maybeAnnotated(withIssues, anyTypeIssueAnnotation, "Json"),
            (_nullType) =>
                maybeAnnotated(withIssues, nullTypeIssueAnnotation, "Unit"),
            (_boolType) => "Bool",
            (_integerType) => "Int",
            (_doubleType) => "JsonNumber",
            (_stringType) => "String",
            (arrayType) => ["Array ", this.argument(typeFor(arrayType.items))],
            (classType) => this.nameForNamedType(classType),
            (mapType) => [
                // Lean doesn't look into abbreviations when it checks that
                // recursive types are well-founded.
                isRecursive ? "Std.TreeMap.Raw String " : "JsonMap ",
                this.argument(typeFor(mapType.values)),
            ],
            (enumType) => this.nameForNamedType(enumType),
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                return nullable !== null
                    ? this.nonNullType(nullable, isRecursive, withIssues)
                    : this.nameForNamedType(unionType);
            },
        );
    }

    private leanType(
        t: Type,
        isRecursive: boolean,
        withIssues = false,
    ): Sourcelike {
        const nonNullType = this.nonNullType(t, isRecursive, withIssues);
        return canBeNull(t)
            ? ["Option ", this.argument(nonNullType)]
            : nonNullType;
    }

    // Types with arguments are arrays, everything else is one word.
    private argument(type: Sourcelike): Sourcelike {
        return Array.isArray(type) ? ["(", type, ")"] : type;
    }

    private fieldType(field: Field, isRecursive: boolean): Sourcelike {
        const nonNullType = this.nonNullType(field.type, isRecursive, true);
        return field.isOptional || field.isNullable
            ? ["Option ", this.argument(nonNullType)]
            : nonNullType;
    }

    private fieldsOf(c: ClassType): Field[] {
        const fields: Field[] = [];
        this.forEachClassProperty(
            c,
            "none",
            (name, key, { isOptional, type }: ClassProperty) =>
                fields.push({
                    isNullable: canBeNull(type),
                    isOptional,
                    key,
                    name,
                    type,
                }),
        );
        return fields;
    }

    private forEachMember(
        u: UnionType,
        f: (name: Name, t: Type) => void,
    ): void {
        const nonNulls = new Set(removeNullFromUnion(u)[1]);
        // JSON has one kind of number, so 1 would have two values. Any
        // integer is a `JsonNumber`, too.
        const integer = u.findMember("integer");
        if (integer !== undefined && u.findMember("double") !== undefined) {
            nonNulls.delete(integer);
        }

        this.forEachUnionMember(u, nonNulls, "none", null, f);
    }

    private makeGroups(): TypeGroup[] {
        const componentForType = new Map<Type, ReadonlySet<Type>>();
        const components = this.typeGraph
            .makeGraph(false, (t) => t.getChildren())
            .stronglyConnectedComponents();
        for (const component of components.nodes) {
            for (const t of component) componentForType.set(t, component);
        }

        const groups: TypeGroup[] = [];
        let previous: ReadonlySet<Type> | undefined;
        const add = (type: Type, name: Name): void => {
            const component = defined(componentForType.get(type));
            if (component !== previous) {
                const isRecursive =
                    component.size > 1 || type.getChildren().has(type);
                groups.push({
                    recursive: isRecursive ? component : new Set(),
                    types: [],
                });
            }

            previous = component;
            groups[groups.length - 1].types.push({ name, type });
        };

        this.forEachNamedType(
            "none",
            (c: ClassType, name: Name) => add(c, name),
            add,
            add,
        );
        return groups;
    }

    private emitMutual(isMutual: boolean, emit: () => void): void {
        if (isMutual) this.emitLine("mutual");
        emit();
        if (isMutual) this.emitLine("end");
    }

    private emitTypeDeclaration(
        { name, type }: NamedType,
        isRecursive: boolean,
    ): void {
        this.emitDescription(this.descriptionForType(type));
        if (type instanceof ClassType) {
            this.emitLine("structure ", name, " where");
            this.indent(() => {
                for (const field of this.fieldsOf(type)) {
                    this.emitDescription(
                        this.descriptionForClassProperty(type, field.key),
                    );
                    this.emitLine(
                        field.name,
                        " : ",
                        this.fieldType(field, isRecursive),
                    );
                }
            });
        } else {
            this.emitLine("inductive ", name, " where");
            this.indent(() => {
                if (type instanceof EnumType) {
                    this.forEachEnumCase(type, "none", (caseName) =>
                        this.emitLine("| ", caseName),
                    );
                } else if (type instanceof UnionType) {
                    this.forEachMember(type, (caseName, t) =>
                        this.emitLine(
                            "| ",
                            caseName,
                            " (x : ",
                            this.leanType(t, isRecursive, true),
                            ")",
                        ),
                    );
                }
            });
        }

        this.indent(() => this.emitLine("deriving BEq, Repr"));
    }

    private emitTypes(groups: readonly TypeGroup[]): void {
        for (const { recursive, types } of groups) {
            this.ensureBlankLine();
            this.emitMutual(types.length > 1, () => {
                for (const type of types) {
                    this.ensureBlankLine();
                    this.emitTypeBlock(type.type, () =>
                        this.emitTypeDeclaration(type, recursive.size > 0),
                    );
                }
            });
        }

        this.forEachTopLevel("leading-and-interposing", (t, name) => {
            if (this.isDeclaredAs(t, name)) return;
            this.emitDescription(this.descriptionForType(t));
            this.emitLine("abbrev ", name, " := ", this.leanType(t, false));
        });
    }

    /** Whether a top level has a declaration, and not just another name. */
    private isDeclaredAs(t: Type, name: Name): boolean {
        return this.isDeclared(t) && this.nameForNamedType(t) === name;
    }

    /** JSON for the value `x` of a type that is part of the recursion. */
    private encode(
        t: Type,
        x: Sourcelike,
        recursive: ReadonlySet<Type>,
    ): Sourcelike {
        if (!recursive.has(t)) return ["JsonCodec.toJson ", x];
        if (canBeNull(t)) {
            return [
                "Codec.ofOption ",
                x,
                " fun x _ => ",
                this.encodeNonNull(t, "x", recursive),
            ];
        }

        return this.encodeNonNull(t, x, recursive);
    }

    private encodeNonNull(
        t: Type,
        x: Sourcelike,
        recursive: ReadonlySet<Type>,
    ): Sourcelike {
        if (t instanceof ArrayType) {
            const items = this.encode(t.items, "x", recursive);
            return ["Codec.ofArray ", x, " fun x _ => ", items];
        }

        if (t instanceof MapType) {
            const values = this.encode(t.values, "x", recursive);
            return ["Codec.ofMap ", x, " fun x _ => ", values];
        }

        if (t instanceof UnionType) {
            const nullable = nullableFromUnion(t);
            return nullable !== null
                ? this.encode(nullable, x, recursive)
                : [this.nameForNamedType(t), ".toJson ", x];
        }

        return ["Codec.object (", this.nameForNamedType(t), ".fields ", x, ")"];
    }

    /** A function that reads a value, and gets a proof that it's smaller. */
    private decoder(t: Type, recursive: ReadonlySet<Type>): Sourcelike {
        if (!recursive.has(t)) return "Codec.read";
        const nonNull = this.nonNullDecoder(t, recursive);
        return canBeNull(t)
            ? ["fun j _ => Codec.nullable j ", nonNull]
            : nonNull;
    }

    private nonNullDecoder(t: Type, recursive: ReadonlySet<Type>): Sourcelike {
        const nested = (combinator: string, inner: Type): Sourcelike => [
            `fun j _ => Codec.${combinator} j `,
            this.decoder(inner, recursive),
        ];
        if (t instanceof ArrayType) return nested("array", t.items);
        if (t instanceof MapType) return nested("map", t.values);
        if (t instanceof UnionType) {
            const nullable = nullableFromUnion(t);
            if (nullable !== null) return this.decoder(nullable, recursive);
        }

        return ["fun j _ => ", this.nameForNamedType(t), ".fromJson j"];
    }

    /** The proof that `x`, the value of a type, survives the round trip. */
    private proof(
        t: Type,
        x: Sourcelike,
        recursive: ReadonlySet<Type>,
    ): Sourcelike {
        if (!recursive.has(t)) return "JsonCodec.roundTrip _";
        return canBeNull(t)
            ? [
                  "Codec.nullable_ofOption (",
                  this.notNullProof(t, recursive),
                  ") fun x _ _ => ",
                  this.nonNullProof(t, "x", recursive),
              ]
            : this.nonNullProof(t, x, recursive);
    }

    private nonNullProof(
        t: Type,
        x: Sourcelike,
        recursive: ReadonlySet<Type>,
    ): Sourcelike {
        if (!recursive.has(t)) return "JsonCodec.roundTrip _";
        const nested = (theorem: string, inner: Type): Sourcelike => [
            `Codec.${theorem} fun x _ _ => `,
            this.proof(inner, "x", recursive),
        ];
        if (t instanceof ArrayType) return nested("array_ofArray", t.items);
        if (t instanceof MapType) return nested("map_ofMap", t.values);
        if (t instanceof UnionType) {
            const nullable = nullableFromUnion(t);
            if (nullable !== null) return this.proof(nullable, x, recursive);
        }

        return [this.nameForNamedType(t), ".roundTrip ", x];
    }

    /** The proof that a value isn't written as `null`. */
    private notNullProof(t: Type, recursive: ReadonlySet<Type>): Sourcelike {
        const nullable = t instanceof UnionType ? nullableFromUnion(t) : null;
        const nonNull = nullable ?? t;
        if (!recursive.has(nonNull)) return "fun _ _ => NotNull.notNull _";
        return nonNull instanceof UnionType
            ? ["fun _ _ => ", this.nameForNamedType(nonNull), ".notNull _"]
            : nonNull instanceof ClassType
              ? "fun _ _ => Codec.object_notNull _"
              : "fun _ _ => nofun";
    }

    /** What a structure writes for each of its fields */
    private emitFields(
        c: ClassType,
        name: Name,
        recursive: ReadonlySet<Type>,
    ): void {
        const isRecursive = recursive.size > 0;
        const fields = this.fieldsOf(c);
        const names = this.commaSeparated(fields.map((f) => f.name));
        if (isRecursive) {
            this.emitLine(
                "def ",
                name,
                ".fields : ",
                name,
                " → List (String × Option Json)",
            );
        } else {
            this.emitLine(
                "def ",
                name,
                ".fields (",
                fields.length === 0 ? "_" : "x",
                " : ",
                name,
                ") : List (String × Option Json) := [",
            );
        }

        this.indent(() => {
            if (isRecursive) this.emitLine("| ⟨", names, "⟩ => [");
            fields.forEach((field, i) => {
                const end = i === fields.length - 1 ? ")]" : "),";
                const x = isRecursive ? field.name : ["x.", field.name];
                this.emitLine(
                    "(",
                    stringLiteral(field.key),
                    ", ",
                    this.encodeField(field, x, recursive),
                    end,
                );
            });
            if (fields.length === 0) this.emitLine("]");
        });
        if (fields.length === 0) return;
        // Within `mutual`, theorems and definitions can't be mixed.
        if (!isRecursive) this.emitDistinct(name);
    }

    private emitDistinct(name: Name): void {
        this.ensureBlankLine();
        this.emitLine(
            "theorem ",
            name,
            ".distinct (x : ",
            name,
            ") : Codec.distinct (x.fields.map (·.1)) := by",
        );
        this.indent(() =>
            this.emitLine(
                "cases x; simp only [",
                name,
                ".fields, List.map]; decide +kernel",
            ),
        );
    }

    private commaSeparated(items: Sourcelike[]): Sourcelike[] {
        return items.flatMap((item, i) => (i === 0 ? [item] : [", ", item]));
    }

    private encodeField(
        { isOptional, type }: Field,
        x: Sourcelike,
        recursive: ReadonlySet<Type>,
    ): Sourcelike {
        if (!recursive.has(type)) {
            return [isOptional ? "Codec.optField " : "Codec.field ", x];
        }

        return isOptional
            ? [
                  "Codec.mapOption ",
                  x,
                  " fun x _ => ",
                  this.encodeNonNull(type, "x", recursive),
              ]
            : ["some (", this.encode(type, x, recursive), ")"];
    }

    private emitStructureReader(
        c: ClassType,
        recursive: ReadonlySet<Type>,
    ): void {
        const fields = this.fieldsOf(c);
        this.emitLine("Codec.expectObject j");
        for (const field of fields) {
            const { isOptional, name, key, type } = field;
            const combinator = !isOptional
                ? "required"
                : field.isNullable
                  ? "optionalNullable"
                  : "optional";
            this.emitLine(
                "let ",
                name,
                ` ← Codec.${combinator} j ${stringLiteral(key)} `,
                isOptional && recursive.has(type)
                    ? this.nonNullDecoder(type, recursive)
                    : this.decoder(type, recursive),
            );
        }

        const names = fields.map((f) => f.name);
        const line = ["return { ", ...this.commaSeparated(names), " }"];
        if (fields.length === 0) {
            this.emitLine("return {}");
        } else if (this.sourcelikeToString(line).length <= maxLineLength - 4) {
            this.emitLine(line);
        } else {
            this.emitLine("return {");
            this.indent(() => {
                for (const name of names) this.emitLine(name, ",");
            });
            this.emitLine("}");
        }
    }

    private emitStructureProof(
        c: ClassType,
        structureName: Name,
        recursive: ReadonlySet<Type>,
    ): void {
        const isRecursive = recursive.size > 0;
        const fields = this.fieldsOf(c);
        this.emitLine("refine Codec.bind_ok rfl ?_");
        fields.forEach(({ isOptional, isNullable, name, type }, i) => {
            const find = [
                "(Codec.find_field (",
                structureName,
                `.distinct _) ${i} `,
                // Definitions of recursive types only unfold in `rw`.
                isRecursive
                    ? ["(by rw [", structureName, ".fields]; rfl)"]
                    : "rfl",
                ")",
            ];
            const theorem = !isOptional
                ? "required"
                : isNullable
                  ? "optionalNullable"
                  : "optional";
            const value = isRecursive ? name : ["x.", name];
            // Lean can't infer how values of recursive types are written.
            let writer: Sourcelike = [];
            if (recursive.has(type)) {
                writer = isOptional
                    ? [
                          "(g := fun x _ => ",
                          this.encodeNonNull(type, "x", recursive),
                          ") ",
                      ]
                    : ["(c := ", this.encode(type, value, recursive), ") "];
            }

            this.emitLine(
                `refine Codec.bind_ok (Codec.${theorem}_object (v := `,
                value,
                ") ",
                writer,
                find,
                isOptional && isNullable
                    ? [" (", this.notNullProof(type, recursive), ")"]
                    : "",
                isOptional
                    ? [
                          " fun x _ _ => ",
                          this.nonNullProof(type, "x", recursive),
                      ]
                    : [" fun _ => ", this.proof(type, value, recursive)],
                ") ?_",
            );
        });

        this.emitLine("rfl");
    }

    private emitUnionReader(
        u: UnionType,
        name: Name,
        recursive: ReadonlySet<Type>,
    ): void {
        const isRecursive = recursive.size > 0;
        this.forEachMember(u, (caseName, t) => {
            const [jsonConstructor, kind] = jsonKind(t);
            this.emitLine(
                isRecursive ? `| .${kind} => ` : `| .${jsonConstructor} _ => `,
                ".",
                caseName,
                " <$> ",
                recursive.has(t)
                    ? this.readerCall(t, recursive)
                    : "JsonCodec.fromJson j",
            );
        });
        this.emitLine('| _ => .error "unexpected value for ', name, '"');
    }

    /** Reads a value of a type in the recursion from `j`. */
    private readerCall(t: Type, recursive: ReadonlySet<Type>): Sourcelike {
        if (t instanceof ArrayType) {
            return ["Codec.array j ", this.decoder(t.items, recursive)];
        }

        if (t instanceof MapType) {
            return ["Codec.map j ", this.decoder(t.values, recursive)];
        }

        return [this.nameForNamedType(t), ".fromJson j"];
    }

    private emitInstanceHeader(name: Name): void {
        this.emitLine("instance : JsonCodec ", name, " where");
    }

    private emitEnumCodec(e: EnumType, name: Name): void {
        const cases: Array<[Name, string]> = [];
        this.forEachEnumCase(e, "none", (caseName, jsonName) =>
            cases.push([caseName, stringLiteral(jsonName)]),
        );

        this.emitLine("def ", name, ".jsonName : ", name, " → String");
        this.indent(() => {
            for (const [caseName, literal] of cases) {
                this.emitLine("| .", caseName, " => ", literal);
            }
        });
        this.ensureBlankLine();
        this.emitLine(
            "def ",
            name,
            ".jsonNames : List (String × ",
            name,
            ") := [",
        );
        this.indent(() =>
            cases.forEach(([caseName, literal], i) => {
                const end = i === cases.length - 1 ? ")]" : "),";
                this.emitLine("(", literal, ", .", caseName, end);
            }),
        );
        this.ensureBlankLine();
        this.emitLine(
            "theorem ",
            name,
            ".distinct : Codec.distinct (",
            name,
            ".jsonNames.map (·.1)) := by decide +kernel",
        );
        this.ensureBlankLine();
        this.emitLine(
            "theorem ",
            name,
            ".jsonNames_ctorIdx (x : ",
            name,
            ") :",
        );
        this.indent(() =>
            this.emitLine(
                name,
                ".jsonNames[x.ctorIdx]? = some (x.jsonName, x) := by cases x <;> rfl",
            ),
        );
        this.ensureBlankLine();
        this.emitInstanceHeader(name);
        this.indent(() => {
            this.emitLine("toJson x := .str x.jsonName");
            this.emitLine("fromJson := Codec.choose ", name, ".jsonNames");
            this.emitLine(
                "roundTrip x := Codec.choose_name ",
                name,
                ".distinct _ x.jsonNames_ctorIdx",
            );
        });
        this.ensureBlankLine();
        this.emitLine("instance : NotNull ", name, " := ⟨nofun⟩");
    }

    private emitCodec({ name, type }: NamedType): void {
        const none: ReadonlySet<Type> = new Set();
        if (type instanceof ClassType) {
            this.emitFields(type, name, none);
            this.ensureBlankLine();
            this.emitInstanceHeader(name);
            this.indent(() => {
                this.emitLine("toJson x := Codec.object x.fields");
                this.emitLine("fromJson j := do");
                this.indent(() => this.emitStructureReader(type, none));
                this.emitLine(
                    "roundTrip ",
                    type.getProperties().size === 0 ? "_" : "x",
                    " := by",
                );
                this.indent(() => this.emitStructureProof(type, name, none));
            });
            this.ensureBlankLine();
            this.emitLine(
                "instance : NotNull ",
                name,
                " := ⟨fun _ => Codec.object_notNull _⟩",
            );
        } else if (type instanceof EnumType) {
            this.emitEnumCodec(type, name);
        } else if (type instanceof UnionType) {
            this.emitInstanceHeader(name);
            this.indent(() => {
                this.emitLine("toJson");
                this.indent(() =>
                    this.forEachMember(type, (caseName) =>
                        this.emitLine(
                            "| .",
                            caseName,
                            " x => JsonCodec.toJson x",
                        ),
                    ),
                );
                this.emitLine("fromJson j := match j with");
                this.indent(() => this.emitUnionReader(type, name, none));
                this.emitLine("roundTrip");
                this.indent(() =>
                    this.forEachMember(type, (caseName) =>
                        this.emitLine(
                            "| .",
                            caseName,
                            " x => Codec.map_ok _ (JsonCodec.roundTrip x)",
                        ),
                    ),
                );
            });
            this.ensureBlankLine();
            this.emitLine("instance : NotNull ", name, " where");
            this.indent(() => {
                this.emitLine("notNull");
                this.indent(() =>
                    this.forEachMember(type, (caseName) =>
                        this.emitLine(
                            "| .",
                            caseName,
                            " x => NotNull.notNull x",
                        ),
                    ),
                );
            });
        }
    }

    private emitRecursiveCodecs({ recursive, types }: TypeGroup): void {
        const interposing = (emit: (t: NamedType) => void): void => {
            this.ensureBlankLine();
            this.emitMutual(types.length > 1, () => {
                for (const type of types) {
                    this.ensureBlankLine();
                    emit(type);
                }
            });
        };

        interposing(({ name, type }) => {
            if (type instanceof ClassType) {
                this.emitFields(type, name, recursive);
                return;
            }

            this.emitLine("def ", name, ".toJson : ", name, " → Json");
            this.indent(() =>
                this.forEachMember(type as UnionType, (caseName, t) =>
                    this.emitLine(
                        "| .",
                        caseName,
                        " x => ",
                        this.encode(t, "x", recursive),
                    ),
                ),
            );
        });

        for (const { name, type } of types) {
            if (!(type instanceof ClassType)) continue;
            this.ensureBlankLine();
            this.emitLine(
                "def ",
                name,
                ".toJson (x : ",
                name,
                ") : Json := Codec.object x.fields",
            );
            this.emitDistinct(name);
        }

        interposing(({ name, type }) => {
            const header = [
                "def ",
                name,
                ".fromJson (j : Json) : Except String ",
                name,
                " := ",
            ];
            if (type instanceof ClassType) {
                this.emitLine(header, "do");
                this.indent(() => this.emitStructureReader(type, recursive));
                this.emitLine("termination_by (sizeOf j, 0)");
            } else {
                this.emitLine(header, "match Codec.kind j with");
                this.indent(() =>
                    this.emitUnionReader(type as UnionType, name, recursive),
                );
                this.emitLine("termination_by (sizeOf j, 1)");
            }
        });

        for (const { name, type } of types) {
            if (type instanceof ClassType) continue;
            this.ensureBlankLine();
            this.emitLine(
                "theorem ",
                name,
                ".notNull (x : ",
                name,
                ") : x.toJson ≠ .null := by",
            );
            this.indent(() => {
                this.emitLine("cases x <;> rw [", name, ".toJson]");
                this.forEachMember(type as UnionType, (_, t) =>
                    this.emitLine(
                        recursive.has(t)
                            ? "· nofun"
                            : "· exact NotNull.notNull _",
                    ),
                );
            });
        }

        interposing(({ name, type }) => {
            this.emitLine(
                "theorem ",
                name,
                ".roundTrip : ∀ x : ",
                name,
                ", ",
                name,
                ".fromJson x.toJson = .ok x",
            );
            this.indent(() => {
                if (type instanceof ClassType) {
                    this.emitLine(
                        "| ⟨",
                        this.commaSeparated(
                            this.fieldsOf(type).map((f) => f.name),
                        ),
                        "⟩ => by",
                    );
                    this.indent(() => {
                        this.emitLine(
                            "rw [",
                            name,
                            ".fromJson, ",
                            name,
                            ".toJson]",
                        );
                        this.emitStructureProof(type, name, recursive);
                    });
                    return;
                }

                this.forEachMember(type as UnionType, (caseName, t) => {
                    this.emitLine("| .", caseName, " x => by");
                    this.indent(() => {
                        this.emitLine(
                            "rw [",
                            name,
                            ".toJson, ",
                            name,
                            ".fromJson]",
                        );
                        this.emitLine(
                            "exact Codec.map_ok _ (",
                            this.proof(t, "x", recursive),
                            ")",
                        );
                    });
                });
            });
        });

        for (const { name, type } of types) {
            this.ensureBlankLine();
            this.emitLine(
                "instance : JsonCodec ",
                name,
                " := ⟨",
                name,
                ".toJson, ",
                name,
                ".fromJson, ",
                name,
                ".roundTrip⟩",
            );
            this.emitLine(
                "instance : NotNull ",
                name,
                " := ⟨",
                type instanceof ClassType
                    ? "fun _ => Codec.object_notNull _"
                    : [name, ".notNull"],
                "⟩",
            );
        }
    }

    private emitRuntime(groups: readonly TypeGroup[]): void {
        const kinds = this.typeKinds();
        const fields = groups.flatMap((group) =>
            group.types.flatMap(({ type }) =>
                type instanceof ClassType ? this.fieldsOf(type) : [],
            ),
        );
        const hasOptional = fields.some((f) => f.isOptional);
        const hasNullable = Array.from(this.typeGraph.allTypesUnordered()).some(
            canBeNull,
        );
        // The `null` of a union only becomes an `Option`.
        const hasNull = [
            ...this.topLevels.values(),
            ...Array.from(this.typeGraph.allTypesUnordered())
                .filter((t) => !(t instanceof UnionType))
                .flatMap((t) => Array.from(t.getChildren())),
        ].some((t) => t.kind === "null");
        const recursiveUnions = groups.some(
            ({ recursive, types }) =>
                recursive.size > 0 &&
                types.some(({ type }) => type instanceof UnionType),
        );

        const definitions: Array<[boolean, string]> = [
            [true, runtime.base],
            [kinds.has("class") || kinds.has("enum"), runtime.distinct],
            [kinds.has("enum"), runtime.enums],
            [kinds.has("class"), runtime.objects],
            [fields.some((f) => !f.isOptional), runtime.required],
            [hasOptional, runtime.mapOption],
            [
                fields.some((f) => f.isOptional && !f.isNullable),
                runtime.optional,
            ],
            [hasNullable, runtime.nullable],
            [hasNullable, runtime.ofOption],
            [
                fields.some((f) => f.isOptional && f.isNullable),
                runtime.optionalNullable,
            ],
            [kinds.has("array"), runtime.arrays],
            [kinds.has("map"), runtime.maps],
            [kinds.has("integer"), runtime.integers],
            [recursiveUnions, runtime.kinds],
        ];
        const codecs: Array<[boolean, string]> = [
            [kinds.has("any"), runtime.anyCodec],
            [hasNull, runtime.nullCodec],
            [kinds.has("bool"), runtime.boolCodec],
            [kinds.has("integer"), runtime.integerCodec],
            [kinds.has("double"), runtime.doubleCodec],
            [kinds.has("string"), runtime.stringCodec],
            [kinds.has("array"), runtime.arrayCodec],
            [kinds.has("map"), runtime.mapCodec],
            [hasNullable, runtime.optionCodec],
            [kinds.has("class"), runtime.read],
            [fields.some((f) => !f.isOptional), runtime.field],
            [hasOptional, runtime.optField],
        ];
        const emit = (parts: Array<[boolean, string]>): void => {
            for (const [isNeeded, code] of parts) {
                if (!isNeeded) continue;
                this.ensureBlankLine();
                this.emitCode(code);
            }
        };

        this.ensureBlankLine();
        this.emitLine("namespace Codec");
        if (kinds.has("class") || kinds.has("map")) {
            this.emitLine("open Std.DTreeMap.Internal (Impl)");
        }

        emit(definitions);
        this.ensureBlankLine();
        this.emitLine("end Codec");
        this.ensureBlankLine();
        this.emitCode(runtime.classes);
        this.ensureBlankLine();
        this.emitLine("namespace Codec");
        this.emitLine("variable {α : Type}");
        emit(codecs);
        this.ensureBlankLine();
        this.emitLine("end Codec");
    }

    private emitTopLevelFunctions(
        t: Type,
        name: Name,
        groups: readonly TypeGroup[],
    ): void {
        this.emitLine("/-- Reads a value from JSON text. -/");
        this.emitLine(
            "def ",
            name,
            ".ofJsonString (json : String) : Except String ",
            name,
            " :=",
        );
        this.indent(() =>
            this.emitLine("Lean.Json.parse json >>= JsonCodec.fromJson"),
        );
        this.ensureBlankLine();
        this.emitLine("/-- Writes a value as JSON text. -/");
        this.emitLine(
            "def ",
            name,
            ".toJsonString (x : ",
            name,
            ") : String :=",
        );
        this.indent(() => this.emitLine("(JsonCodec.toJson x).compress"));

        // Recursive types have this theorem already.
        if (
            this.isDeclaredAs(t, name) &&
            groups.some(({ recursive }) => recursive.has(t))
        )
            return;
        this.ensureBlankLine();
        this.emitLine(
            "/-- Reading back the JSON of any value gives the same value. -/",
        );
        this.emitLine("theorem ", name, ".roundTrip (x : ", name, ") :");
        this.indent(() =>
            this.emitLine(
                "JsonCodec.fromJson (JsonCodec.toJson x) = .ok x := JsonCodec.roundTrip x",
            ),
        );
    }

    private typeKinds(): ReadonlySet<string> {
        return new Set(
            Array.from(this.typeGraph.allTypesUnordered(), (t) => t.kind),
        );
    }

    private emitUsage(): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
            return;
        }

        if (this._options.justTypes) return;

        const namespace = this._options.namespace;
        this.emitLine("-- To read and write JSON:");
        this.emitLine("--");
        this.forEachTopLevel("none", (_, name) => {
            const qualified = [namespace, ".", name];
            this.emitLine("--   ", qualified, ".ofJsonString json");
            this.emitLine("--   ", qualified, ".toJsonString value");
        });
        this.emitLine("--");
        this.emitLine(
            "-- Lean checks the proofs below: turning any value into a `Lean.Json` and back",
        );
        this.emitLine(
            "-- gives the same value. Parsing and printing the text is up to Lean's library.",
        );
    }

    /** Options that Lean only needs for types with many fields or cases */
    private emitOptions(groups: readonly TypeGroup[]): void {
        const isLarge = groups.some(({ types }) =>
            types.some(({ type }) => {
                const size =
                    type instanceof ClassType
                        ? type.getProperties().size
                        : type instanceof EnumType
                          ? type.cases.size
                          : 0;
                return size > maxDefaultSize;
            }),
        );
        if (!isLarge) return;
        this.ensureBlankLine();
        this.emitLine("set_option maxRecDepth 100000");
        this.emitLine("set_option maxHeartbeats 0");
    }

    protected emitSourceStructure(): void {
        const { justTypes, namespace } = this._options;
        const kinds = this.typeKinds();
        this.emitUsage();
        this.ensureBlankLine();
        const hasMaps = kinds.has("map");
        const usesTrees = !justTypes && (hasMaps || kinds.has("class"));
        this.emitLine("import Lean.Data.Json");
        if (usesTrees) {
            this.emitLine("import Std.Data.TreeMap.Raw.Lemmas");
            this.emitLine("import Std.Data.TreeMap.Raw.WF");
        } else if (hasMaps) {
            this.emitLine("import Std.Data.TreeMap.Raw");
        }

        this.ensureBlankLine();
        this.emitLine("namespace ", namespace);
        this.ensureBlankLine();
        this.emitLine("open Lean (Json JsonNumber)");
        if (hasMaps) {
            this.ensureBlankLine();
            this.emitLine("/-- A JSON object with arbitrary keys. -/");
            this.emitLine(
                "abbrev JsonMap (α : Type) := Std.TreeMap.Raw String α",
            );
        }

        if (kinds.has("any")) {
            this.ensureBlankLine();
            this.emitLine(
                "instance : Repr Json := ⟨fun json _ => json.pretty⟩",
            );
        }

        const groups = this.makeGroups();
        this.emitOptions(groups);
        this.emitTypes(groups);
        if (!justTypes) {
            this.emitRuntime(groups);
            // Fields can have the same name as a constructor.
            this.ensureBlankLine();
            this.emitLine("set_option linter.constructorNameAsVariable false");
            for (const group of groups) {
                this.ensureBlankLine();
                if (group.recursive.size > 0) {
                    this.emitRecursiveCodecs(group);
                } else {
                    for (const type of group.types) this.emitCodec(type);
                }
            }

            this.forEachTopLevel("leading-and-interposing", (t, name) =>
                this.emitTopLevelFunctions(t, name, groups),
            );
        }

        this.ensureBlankLine();
        this.emitLine("end ", namespace);
    }
}
