import {
    ConvenienceRenderer,
    type ForbiddenWordsInfo,
} from "../../ConvenienceRenderer.js";
import { DependencyName, type Name, Namer } from "../../Naming.js";
import type { RenderContext } from "../../Renderer.js";
import type { OptionValues } from "../../RendererOptions/index.js";
import { type Sourcelike, modifySource } from "../../Source.js";
import { snakeCase } from "../../support/Strings.js";
import { defined, panic } from "../../support/Support.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import {
    ArrayType,
    ClassType,
    type EnumType,
    MapType,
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
import { stringEscape } from "../Ruby/utils.js";

import {
    forbiddenEnumCaseNames,
    forbiddenPropertyNames,
    forbiddenTypeNames,
} from "./constants.js";
import type { sorbetOptions } from "./language.js";
import { constantNameStyle, propertyNameStyle } from "./utils.js";

const typeNamer = new Namer("types", constantNameStyle, []);
const propertyNamer = new Namer("properties", propertyNameStyle, []);
const enumCaseNamer = new Namer("enum-cases", constantNameStyle, []);

// The kinds of types that are strings in JSON, from the most to the least
// specific.
const stringKinds = ["date-time", "date", "enum", "string"];

function stringLiteral(s: string): string {
    return `"${stringEscape(s)}"`;
}

function isNilable(t: Type): boolean {
    return t.isNullable || t.kind === "any";
}

export class SorbetRenderer extends ConvenienceRenderer {
    private readonly _converterNames = new Map<Name, Name>();

    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<typeof sorbetOptions>,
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
        return t instanceof ClassType || t instanceof UnionType
            ? this.isDeclared(t)
            : false;
    }

    protected forbiddenNamesForGlobalNamespace(): readonly string[] {
        return forbiddenTypeNames;
    }

    protected forbiddenForObjectProperties(
        _c: ClassType,
        _className: Name,
    ): ForbiddenWordsInfo {
        return {
            names: forbiddenPropertyNames,
            includeGlobalForbidden: false,
        };
    }

    protected forbiddenForEnumCases(
        _e: EnumType,
        enumName: Name,
    ): ForbiddenWordsInfo {
        return {
            // Sorbet makes a class for each case, which would hide the enum.
            names: [...forbiddenEnumCaseNames, enumName],
            includeGlobalForbidden: false,
        };
    }

    protected makeNamedTypeNamer(): Namer {
        return typeNamer;
    }

    protected namerForObjectProperty(): Namer {
        return propertyNamer;
    }

    // The members of a union are types, which don't need another name.
    protected makeUnionMemberNamer(): null {
        return null;
    }

    protected makeEnumCaseNamer(): Namer {
        return enumCaseNamer;
    }

    // Unions and top-level types that aren't structs have no class to put
    // methods in, so they get a module.
    protected makeNamedTypeDependencyNames(
        t: Type,
        name: Name,
    ): DependencyName[] {
        return t instanceof UnionType ? this.makeConverterName(name) : [];
    }

    protected makeTopLevelDependencyNames(
        t: Type,
        name: Name,
    ): DependencyName[] {
        const isNamedElsewhere =
            t instanceof ClassType ||
            (t instanceof UnionType && this.isDeclared(t));
        return isNamedElsewhere ? [] : this.makeConverterName(name);
    }

    private makeConverterName(name: Name): DependencyName[] {
        const converterName = new DependencyName(
            typeNamer,
            name.order,
            (lookup) => `${lookup(name)}_converter`,
        );
        this._converterNames.set(name, converterName);
        return [converterName];
    }

    private converterName(name: Name): Name {
        return defined(this._converterNames.get(name));
    }

    private isDeclared(t: Type): boolean {
        return t instanceof UnionType ? this.unionNeedsName(t) : isNamedType(t);
    }

    // A top-level type that is only nilable needs an alias.
    protected namedTypeToNameForTopLevel(t: Type): Type | undefined {
        return this.isDeclared(t) ? t : undefined;
    }

    private isTopLevel(t: Type): boolean {
        return Array.from(this.topLevels.values()).includes(t);
    }

    private emitBlock(source: Sourcelike, emit: () => void): void {
        this.emitLine(source);
        this.indent(emit);
        this.emitLine("end");
    }

    private emitMethod(
        name: string,
        parameter: Sourcelike | undefined,
        returnType: Sourcelike,
        emit: () => void,
    ): void {
        this.ensureBlankLine();
        this.emitLine(
            "sig { ",
            parameter === undefined ? "" : ["params(", parameter, ")."],
            "returns(",
            returnType,
            ") }",
        );
        this.emitBlock(["def ", name], emit);
    }

    /** The type without `T.nilable`, even if it can be `nil`. */
    private nonNilType(
        t: Type,
        typeForUnion: (u: UnionType) => Sourcelike,
    ): Sourcelike {
        const recur = (child: Type): Sourcelike =>
            this.sorbetType(child, false, typeForUnion);
        return matchType<Sourcelike>(
            t,
            (_anyType) => "T.untyped",
            (_nullType) => "NilClass",
            (_boolType) => "T::Boolean",
            (_integerType) => "Integer",
            (_doubleType) => "Float",
            (_stringType) => "String",
            (arrayType) => ["T::Array[", recur(arrayType.items), "]"],
            (classType) => this.nameForNamedType(classType),
            (mapType) => ["T::Hash[String, ", recur(mapType.values), "]"],
            (enumType) => this.nameForNamedType(enumType),
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                return nullable !== null
                    ? this.nonNilType(nullable, typeForUnion)
                    : typeForUnion(unionType);
            },
            (transformedStringType) => {
                switch (transformedStringType.kind) {
                    case "date":
                        return "Date";
                    case "date-time":
                        return "Time";
                    default:
                        return panic(
                            `Transformed string type ${transformedStringType.kind} not supported`,
                        );
                }
            },
        );
    }

    private sorbetType(
        t: Type,
        isOptional = false,
        typeForUnion: (u: UnionType) => Sourcelike = (u) =>
            this.nameForNamedType(u),
    ): Sourcelike {
        const type = this.nonNilType(t, typeForUnion);
        const needsNilable =
            t.kind !== "any" &&
            t.kind !== "null" &&
            (isOptional || t.isNullable);
        return needsNilable ? ["T.nilable(", type, ")"] : type;
    }

    /**
     * Whether an alias for the union would contain itself, which only works
     * when there is a struct in between.
     */
    private isPartOfAlias(u: UnionType, t: Type): boolean {
        const visited = new Set<Type>();
        const visit = (child: Type): boolean => {
            if (child === u) return true;
            if (visited.has(child) || child instanceof ClassType) return false;
            visited.add(child);
            return Array.from(child.getChildren()).some(visit);
        };
        return visit(t);
    }

    /** Whether the parsed JSON for this type already is its value. */
    private isSameAsJSON(t: Type): boolean {
        if (t instanceof ArrayType) return this.isSameAsJSON(t.items);
        if (t instanceof MapType) return this.isSameAsJSON(t.values);
        if (t instanceof UnionType) return this.isUnionSameAsJSON(t);
        return ["any", "null", "bool", "integer", "string"].includes(t.kind);
    }

    /** Like `isSameAsJSON`, but for converting to JSON. */
    private isWrittenAsIs(t: Type): boolean {
        if (t instanceof ArrayType) return this.isWrittenAsIs(t.items);
        if (t instanceof MapType) return this.isWrittenAsIs(t.values);
        if (t instanceof UnionType) return this.isUnionSameAsJSON(t, true);
        return t.kind === "double" || this.isSameAsJSON(t);
    }

    private isUnionSameAsJSON(u: UnionType, isWriting = false): boolean {
        // Every struct, enum, date and double in the union needs conversion.
        const visited = new Set<Type>();
        const visit = (t: Type): boolean => {
            if (visited.has(t)) return true;
            visited.add(t);
            if (
                t instanceof ArrayType ||
                t instanceof MapType ||
                t instanceof UnionType
            ) {
                return Array.from(t.getChildren()).every(visit);
            }

            return isWriting ? this.isWrittenAsIs(t) : this.isSameAsJSON(t);
        };
        return visit(u);
    }

    /**
     * Applies a conversion that needs `e` as an argument, but only if `e`
     * isn't `nil`.
     */
    private convertUnlessNil(
        e: Sourcelike,
        canBeNil: boolean,
        convert: (e: Sourcelike) => Sourcelike,
    ): Sourcelike {
        return canBeNil ? [e, "&.then { |x| ", convert("x"), " }"] : convert(e);
    }

    /**
     * Casts parsed JSON, which is untyped, to a type that has the methods we
     * need. Sorbet checks this when the code runs.
     */
    private cast(e: Sourcelike, type: string, canBeNil: boolean): Sourcelike {
        return canBeNil
            ? ["T.cast(", e, ", T.nilable(", type, "))&"]
            : ["T.cast(", e, ", ", type, ")"];
    }

    private fromDynamic(
        t: Type,
        e: Sourcelike,
        canBeNil = t.isNullable,
        isCast = false,
    ): Sourcelike {
        if (this.isSameAsJSON(t)) return e;

        const call = (receiver: Sourcelike, method: string): Sourcelike =>
            this.convertUnlessNil(e, canBeNil, (x) => [
                receiver,
                ".",
                method,
                "(",
                x,
                ")",
            ]);
        const cast = (type: string): Sourcelike =>
            isCast ? e : this.cast(e, type, canBeNil);
        const unexpected = (): Sourcelike =>
            panic(`Type ${t.kind} needs no conversion`);

        return matchType<Sourcelike>(
            t,
            unexpected,
            unexpected,
            unexpected,
            unexpected,
            (_doubleType) => [cast("Numeric"), ".to_f"],
            unexpected,
            (arrayType) => [
                cast("T::Array[T.untyped]"),
                ".map { |x| ",
                this.fromDynamic(arrayType.items, "x"),
                " }",
            ],
            (classType) =>
                call(this.nameForNamedType(classType), "from_dynamic!"),
            (mapType) => [
                cast("T::Hash[String, T.untyped]"),
                ".transform_values { |x| ",
                this.fromDynamic(mapType.values, "x"),
                " }",
            ],
            (enumType) => call(this.nameForNamedType(enumType), "deserialize"),
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                return nullable !== null
                    ? this.fromDynamic(nullable, e, true)
                    : call(
                          this.converterName(this.nameForNamedType(unionType)),
                          "from_dynamic!",
                      );
            },
            (transformedStringType) =>
                call(
                    transformedStringType.kind === "date" ? "Date" : "Time",
                    "iso8601",
                ),
        );
    }

    private toDynamic(
        t: Type,
        e: Sourcelike,
        canBeNil = t.isNullable,
    ): Sourcelike {
        if (this.isWrittenAsIs(t)) return e;

        const dot = canBeNil ? "&." : ".";
        const unexpected = (): Sourcelike =>
            panic(`Type ${t.kind} needs no conversion`);

        return matchType<Sourcelike>(
            t,
            unexpected,
            unexpected,
            unexpected,
            unexpected,
            unexpected,
            unexpected,
            (arrayType) => [
                e,
                dot,
                "map { |x| ",
                this.toDynamic(arrayType.items, "x"),
                " }",
            ],
            (_classType) => [e, dot, "to_dynamic"],
            (mapType) => [
                e,
                dot,
                "transform_values { |x| ",
                this.toDynamic(mapType.values, "x"),
                " }",
            ],
            (_enumType) => [e, dot, "serialize"],
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null) return this.toDynamic(nullable, e, true);
                if (this.isUnionOfClasses(unionType)) {
                    return [e, dot, "to_dynamic"];
                }

                return this.convertUnlessNil(e, canBeNil, (x) => [
                    this.converterName(this.nameForNamedType(unionType)),
                    ".to_dynamic(",
                    x,
                    ")",
                ]);
            },
            (transformedStringType) => [
                e,
                dot,
                // Without the number of digits, fractions of seconds get lost.
                transformedStringType.kind === "date"
                    ? "iso8601"
                    : "iso8601(9)",
            ],
        );
    }

    private isUnionOfClasses(u: UnionType): boolean {
        const [, nonNulls] = removeNullFromUnion(u);
        return Array.from(nonNulls).every((t) => t instanceof ClassType);
    }

    private emitClass(c: ClassType, className: Name): void {
        this.emitDescription(this.descriptionForType(c));
        this.emitBlock(["class ", className, " < T::Struct"], () => {
            const { justTypes } = this._options;
            if (!justTypes) {
                this.emitLine("extend T::Sig");
                this.ensureBlankLine();
            }

            this.forEachClassProperty(c, "none", (name, jsonName, p) => {
                this.emitDescription(
                    this.descriptionForClassProperty(c, jsonName),
                );
                this.emitLine(
                    "const :",
                    name,
                    ", ",
                    this.sorbetType(p.type, p.isOptional),
                );
            });

            if (justTypes) return;

            this.emitClassFromDynamic(c, className);
            this.emitMethod(
                "self.from_json!(json)",
                "json: String",
                className,
                () => this.emitLine("from_dynamic!(JSON.parse(json))"),
            );
            this.emitClassToDynamic(c);
            this.emitMethod(
                "to_json(options = nil)",
                "options: T.untyped",
                "String",
                () => this.emitLine("JSON.generate(to_dynamic, options)"),
            );
        });
    }

    private emitClassFromDynamic(c: ClassType, className: Name): void {
        this.emitMethod(
            "self.from_dynamic!(hash)",
            "hash: T::Hash[String, T.untyped]",
            className,
            () => {
                if (c.getProperties().size === 0) {
                    this.emitLine("new");
                    return;
                }

                this.emitLine("new(");
                this.indent(() =>
                    this.forEachClassProperty(
                        c,
                        "none",
                        (name, jsonName, p) => {
                            const key = stringLiteral(jsonName);
                            this.emitLine(
                                name,
                                ": ",
                                this.fromDynamic(
                                    p.type,
                                    p.isOptional
                                        ? `hash[${key}]`
                                        : `hash.fetch(${key})`,
                                    p.isOptional || p.type.isNullable,
                                ),
                                ",",
                            );
                        },
                    ),
                );
                this.emitLine(")");
            },
        );
    }

    private emitClassToDynamic(c: ClassType): void {
        const properties = Array.from(c.getProperties().values());
        const emitProperties = (isEmitted: (o: boolean) => boolean): void =>
            this.indent(() =>
                this.forEachClassProperty(c, "none", (name, jsonName, p) => {
                    if (!isEmitted(p.isOptional)) return;
                    this.emitLine(
                        stringLiteral(jsonName),
                        " => ",
                        this.toDynamic(
                            p.type,
                            name,
                            p.isOptional || p.type.isNullable,
                        ),
                        ",",
                    );
                }),
            );

        this.emitMethod(
            "to_dynamic",
            undefined,
            "T::Hash[String, T.untyped]",
            () => {
                if (properties.length === 0) {
                    this.emitLine("{}");
                    return;
                }

                // Optional properties without a value are left out, but
                // required ones have to be there, even if they are `nil`.
                const hasOptional = properties.some((p) => p.isOptional);
                const hasRequiredNil = properties.some(
                    (p) => !p.isOptional && isNilable(p.type),
                );
                this.emitLine("{");
                if (hasOptional && hasRequiredNil) {
                    emitProperties((isOptional) => !isOptional);
                    this.emitLine("}.merge({");
                    emitProperties((isOptional) => isOptional);
                    this.emitLine("}.compact)");
                } else {
                    emitProperties(() => true);
                    this.emitLine(hasOptional ? "}.compact" : "}");
                }
            },
        );
    }

    private emitEnum(e: EnumType, enumName: Name): void {
        this.emitDescription(this.descriptionForType(e));
        this.emitBlock(["class ", enumName, " < T::Enum"], () =>
            this.emitBlock("enums do", () =>
                this.forEachEnumCase(e, "none", (name, jsonName) =>
                    this.emitLine(
                        name,
                        " = new(",
                        stringLiteral(jsonName),
                        ")",
                    ),
                ),
            ),
        );
    }

    private emitUnionAlias(u: UnionType, unionName: Name): void {
        this.emitDescription(this.descriptionForType(u));
        const [, nonNulls] = removeNullFromUnion(u, true);
        const members = Array.from(nonNulls).map((t) =>
            this.sorbetType(t, false, (child) =>
                // Sorbet has no recursive type aliases.
                this.isPartOfAlias(u, child)
                    ? "T.untyped"
                    : this.nameForNamedType(child),
            ),
        );
        this.emitLine(
            unionName,
            " = T.type_alias { T.any(",
            members.map((m, i) => (i === 0 ? m : [", ", m])),
            ") }",
        );
    }

    private emitUnionFromDynamic(u: UnionType, unionName: Name): void {
        const emitCases = (): void => {
            const discriminated = discriminatedUnionForType(u);
            if (discriminated !== undefined) {
                const { property, values } = discriminated;
                this.emitLine(
                    "case ",
                    this.cast("value", "T::Hash[String, T.untyped]", false),
                    `[${stringLiteral(property)}]`,
                );
                for (const [c, value] of values) {
                    this.emitLine(
                        `when ${stringLiteral(value)} then `,
                        this.fromDynamic(c, "value"),
                    );
                }

                return;
            }

            const [, nonNulls] = removeNullFromUnion(u, true);
            const members = Array.from(nonNulls);
            const strings = stringKinds.flatMap((kind) =>
                members.filter((t) => t.kind === kind),
            );

            this.emitLine("case value");
            for (const t of members) {
                if (strings.includes(t)) continue;
                this.emitLine(
                    "when ",
                    this.jsonClass(t),
                    " then ",
                    this.fromDynamic(t, "value", false, true),
                );
            }

            if (strings.length === 1) {
                this.emitLine(
                    "when String then ",
                    this.fromDynamic(strings[0], "value"),
                );
            } else if (strings.length > 1) {
                this.emitLine("when String");
                this.indent(() => this.emitStringAttempts(strings));
            }
        };

        this.emitMethod(
            "self.from_dynamic!(value)",
            "value: T.untyped",
            unionName,
            () => {
                emitCases();
                this.emitLine(
                    'else raise TypeError, "Invalid ',
                    unionName,
                    '"',
                );
                this.emitLine("end");
            },
        );
    }

    private emitStringAttempts([first, ...rest]: Type[]): void {
        if (rest.length === 0) {
            this.emitLine(this.fromDynamic(first, "value"));
            return;
        }

        this.emitLine("begin");
        this.indent(() => this.emitLine(this.fromDynamic(first, "value")));
        this.emitLine("rescue ArgumentError, KeyError");
        this.indent(() => this.emitStringAttempts(rest));
        this.emitLine("end");
    }

    /** The class that `JSON.parse` returns for this type. */
    private jsonClass(t: Type): string {
        switch (t.kind) {
            case "bool":
                return "true, false";
            case "integer":
                return "Integer";
            case "double":
                return "Numeric";
            case "array":
                return "Array";
            case "class":
            case "map":
                return "Hash";
            default:
                return panic(`Unexpected type ${t.kind} in union`);
        }
    }

    private emitUnionToDynamic(u: UnionType, unionName: Name): void {
        this.emitMethod(
            "self.to_dynamic(value)",
            ["value: ", unionName],
            "T.untyped",
            () => {
                const [, nonNulls] = removeNullFromUnion(u, true);
                const members = Array.from(nonNulls);
                this.emitLine("case value");
                for (const t of members) {
                    if (this.isWrittenAsIs(t)) continue;
                    const type =
                        t instanceof ArrayType
                            ? "Array"
                            : t instanceof MapType
                              ? "Hash"
                              : this.sorbetType(t);
                    this.emitLine(
                        "when ",
                        type,
                        " then ",
                        this.toDynamic(t, "value"),
                    );
                }

                if (members.some((t) => this.isWrittenAsIs(t))) {
                    this.emitLine("else value");
                }

                this.emitLine("end");
            },
        );
    }

    private emitConverter(name: Name, emit: () => void): void {
        this.ensureBlankLine();
        this.emitBlock(["module ", this.converterName(name)], () => {
            this.emitLine("extend T::Sig");
            emit();
        });
    }

    private emitUnionConverter(u: UnionType, unionName: Name): void {
        const needsRead = !this.isSameAsJSON(u);
        const needsWrite = !this.isWrittenAsIs(u) && !this.isUnionOfClasses(u);
        const isTopLevel = this.isTopLevel(u);
        if (!needsRead && !needsWrite && !isTopLevel) return;

        this.emitConverter(unionName, () => {
            if (needsRead) this.emitUnionFromDynamic(u, unionName);
            if (needsWrite) this.emitUnionToDynamic(u, unionName);
            if (isTopLevel) this.emitTopLevelMethods(u, this.sorbetType(u));
        });
    }

    private emitTopLevelMethods(t: Type, type: Sourcelike): void {
        this.emitMethod("self.from_json!(json)", "json: String", type, () => {
            // Structs check their properties, but signatures don't look into
            // arrays and hashes.
            this.emitLine(
                "T::Utils.check_type_recursive!(",
                this.fromDynamic(t, "JSON.parse(json)"),
                ", ",
                type,
                ")",
            );
        });
        this.emitMethod(
            "self.to_json(value)",
            ["value: ", type],
            "String",
            () =>
                this.emitLine(
                    "JSON.generate(",
                    this.toDynamic(t, "value"),
                    ")",
                ),
        );
    }

    private emitUsage(): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
            return;
        }

        if (this._options.justTypes) return;

        this.emitLine(
            "# To parse and serialize JSON, add the 'sorbet-runtime' gem, then do:",
        );
        this.emitLine("#");
        this.forEachTopLevel("none", (t, name) => {
            const variable = modifySource(snakeCase, name);
            if (t instanceof ClassType) {
                this.emitLine(
                    "#   ",
                    variable,
                    " = ",
                    name,
                    ".from_json!(json)",
                );
                this.emitLine("#   json = ", variable, ".to_json");
                return;
            }

            const converter = this.converterName(name);
            this.emitLine(
                "#   ",
                variable,
                " = ",
                converter,
                ".from_json!(json)",
            );
            this.emitLine("#   json = ", converter, ".to_json(", variable, ")");
        });
    }

    private emitRequires(): void {
        const kinds = new Set(
            Array.from(this.typeGraph.allTypesUnordered(), (t) => t.kind),
        );
        if (kinds.has("date")) this.emitLine("require 'date'");
        if (!this._options.justTypes) this.emitLine("require 'json'");
        this.emitLine("require 'sorbet-runtime'");
        if (kinds.has("date-time")) this.emitLine("require 'time'");
    }

    private emitInNamespace(
        modules: readonly string[],
        emit: () => void,
    ): void {
        if (modules.length === 0) {
            emit();
            return;
        }

        this.emitBlock(["module ", modules[0]], () =>
            this.emitInNamespace(modules.slice(1), emit),
        );
    }

    private emitForwardDeclarations(hasNamespace: boolean): void {
        let hasDeclarations = false;
        this.forEachDeclaration("interposing", ({ kind, type }) => {
            if (kind !== "forward" || !(type instanceof ClassType)) return;
            hasDeclarations = true;
            // Sorbet doesn't need this. It would take a normal declaration
            // for a struct without properties, and report the real one.
            this.emitCommentLines(["(forward declaration)"]);
            this.emitLine(
                hasNamespace ? "" : "Object.",
                "const_set(:",
                this.nameForNamedType(type),
                ", Class.new(T::Struct))",
            );
        });
        // Aliases are lazy, so they can refer to types that come later.
        this.forEachDeclaration("interposing", ({ kind, type }) => {
            if (kind !== "forward" || !(type instanceof UnionType)) return;
            hasDeclarations = true;
            this.emitUnionAlias(type, this.nameForNamedType(type));
        });
        if (hasDeclarations) this.ensureBlankLine();
    }

    private emitTypes(): void {
        this.forEachNamedType(
            "interposing",
            (c: ClassType, name: Name) => this.emitClass(c, name),
            (e, name) => this.emitEnum(e, name),
            (u, name) => {
                if (!this.isForwardDeclaredType(u))
                    this.emitUnionAlias(u, name);
                if (!this._options.justTypes) this.emitUnionConverter(u, name);
            },
        );

        if (this.haveNamedTypes) this.ensureBlankLine();
        this.forEachTopLevel(
            "interposing",
            (t, name) => {
                // Enums have a name, but no methods for JSON text.
                if (!this.isDeclared(t)) {
                    this.emitDescription(this.descriptionForType(t));
                    this.emitLine(
                        name,
                        " = T.type_alias { ",
                        this.sorbetType(t),
                        " }",
                    );
                }

                if (this._options.justTypes) return;
                this.emitConverter(name, () =>
                    this.emitTopLevelMethods(
                        t,
                        this.isDeclared(t) ? this.sorbetType(t) : name,
                    ),
                );
            },
            (t) =>
                !(t instanceof ClassType) &&
                !(t instanceof UnionType && this.isDeclared(t)),
        );
    }

    protected emitSourceStructure(): void {
        this.emitLine("# typed: strict");
        this.emitLine("# frozen_string_literal: true");
        this.ensureBlankLine();
        this.emitUsage();
        this.ensureBlankLine();
        this.emitRequires();
        this.ensureBlankLine();

        const modules = this._options.namespace
            .split("::")
            .filter((m) => m !== "");
        this.emitInNamespace(modules, () => {
            this.emitForwardDeclarations(modules.length > 0);
            this.emitTypes();
        });
    }
}
