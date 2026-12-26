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
    type ClassProperty,
    ClassType,
    EnumType,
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

import { forbiddenPropertyNames, forbiddenTypeNames } from "./constants.js";
import type { juliaOptions } from "./language.js";
import {
    docstringEscape,
    legalizeName,
    propertyNameStyle,
    stringEscape,
    typeNameStyle,
} from "./utils.js";

const typeNamer = new Namer("types", typeNameStyle, []);
const propertyNamer = new Namer("properties", propertyNameStyle, []);

/**
 * The methods of `from_json` for types that we don't generate. A type is only
 * accepted if it has a method, so that JSON with other types is an error.
 */
const basicMethods = {
    null: "from_json(::Type{Nothing}, ::Nothing) = nothing",
    bool: "from_json(::Type{Bool}, json::Bool) = json",
    integer: "from_json(::Type{Int64}, json::Int64) = json",
    double: "from_json(::Type{Float64}, json::Union{Int64, BigInt, Float64, BigFloat}) = Float64(json)",
    string: "from_json(::Type{String}, json::String) = json",
    date: "from_json(::Type{Date}, json::String) = Date(json)",
    uuid: "from_json(::Type{UUID}, json::String) = UUID(json)",
    any: "from_json(::Type{Any}, json) = json",
    array: "from_json(::Type{Vector{T}}, json::AbstractVector) where {T} = T[from_json(T, x) for x in json]",
    map: "from_json(::Type{Dict{String, T}}, json::AbstractDict) where {T} = Dict{String, T}(k => from_json(T, v) for (k, v) in json)",
    nullable:
        "from_json(::Type{Union{Nothing, T}}, json) where {T} = json === nothing ? nothing : from_json(T, json)",
} as const;

type BasicMethod = keyof typeof basicMethods;

// The kinds of types that are strings in JSON, from the most to the least
// specific.
const stringKinds = ["uuid", "date", "enum", "string"];

function stringLiteral(s: string): string {
    return `"${stringEscape(s)}"`;
}

export class JuliaRenderer extends ConvenienceRenderer {
    private readonly _abstractNames = new Map<Name, Name>();
    private readonly _modules: readonly string[];

    private _typesInCycles: ReadonlySet<Type> | undefined;

    // Julia only takes the names of types that come earlier in the file.
    private readonly _definedTypes = new Set<Type>();

    // Unions with the same members are the same type in Julia.
    private readonly _unionsWithMethod = new Set<string>();

    private readonly _usedMethods = new Set<BasicMethod>();

    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<typeof juliaOptions>,
    ) {
        super(targetLanguage, renderContext);
        this._modules = _options.namespace.split(".").filter((m) => m !== "");
    }

    protected get commentLineStart(): string {
        return "# ";
    }

    protected get needsTypeDeclarationBeforeUse(): boolean {
        return true;
    }

    protected canBeForwardDeclared(t: Type): boolean {
        return (
            t instanceof ClassType ||
            (t instanceof UnionType && this.isDeclared(t))
        );
    }

    protected get enumCasesInGlobalNamespace(): boolean {
        return true;
    }

    protected forbiddenNamesForGlobalNamespace(): readonly string[] {
        return [...forbiddenTypeNames, ...this._modules];
    }

    protected forbiddenForObjectProperties(
        _c: ClassType,
        className: Name,
    ): ForbiddenWordsInfo {
        return {
            // The constructor with keywords calls the one without.
            names: [...forbiddenPropertyNames, className],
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
        return typeNamer;
    }

    protected makeNameForEnumCase(
        e: EnumType,
        enumName: Name,
        caseName: string,
        assignedName: string | undefined,
    ): Name {
        const name = super.makeNameForEnumCase(
            e,
            enumName,
            caseName,
            assignedName,
        );
        if (assignedName !== undefined) return name;

        const suffix =
            legalizeName(caseName) === "" ? typeNameStyle(caseName) : caseName;
        return new DependencyName(
            typeNamer,
            name.order,
            (lookup) => `${lookup(enumName)}_${suffix}`,
        );
    }

    // Structs that refer to each other need an abstract type for the one that
    // comes later.
    protected makeNamedTypeDependencyNames(
        t: Type,
        name: Name,
    ): DependencyName[] {
        if (!(t instanceof ClassType) || !this.isInCycle(t)) return [];
        const abstractName = new DependencyName(
            typeNamer,
            name.order,
            (lookup) => `abstract_${lookup(name)}`,
        );
        this._abstractNames.set(name, abstractName);
        return [abstractName];
    }

    // Which types are declared early is only known once there are names.
    private isInCycle(t: Type): boolean {
        if (this._typesInCycles === undefined) {
            const components = this.typeGraph
                .makeGraph(false, (child) => child.getChildren())
                .stronglyConnectedComponents().nodes;
            this._typesInCycles = new Set(
                Array.from(components).flatMap((component) =>
                    component.size > 1 ? Array.from(component) : [],
                ),
            );
        }

        return this._typesInCycles.has(t);
    }

    private isDeclared(t: Type): boolean {
        return t instanceof UnionType ? this.unionNeedsName(t) : isNamedType(t);
    }

    // A top-level type that is only nullable needs a constant.
    protected namedTypeToNameForTopLevel(t: Type): Type | undefined {
        return this.isDeclared(t) ? t : undefined;
    }

    private emitBlock(source: Sourcelike, emit: () => void): void {
        this.emitLine(source);
        this.indent(emit);
        this.emitLine("end");
    }

    // Comments in front of a type or property are strings, which Julia shows
    // in its help.
    protected emitDescription(description: Sourcelike[] | undefined): void {
        if (description === undefined) return;
        this.emitLine('"""');
        for (const line of description) {
            this.emitLine(modifySource(docstringEscape, line));
        }

        this.emitLine('"""');
    }

    private juliaType(t: Type): Sourcelike {
        return matchType<Sourcelike>(
            t,
            (_anyType) => "Any",
            (_nullType) => "Nothing",
            (_boolType) => "Bool",
            (_integerType) => "Int64",
            (_doubleType) => "Float64",
            (_stringType) => "String",
            (arrayType) => ["Vector{", this.juliaType(arrayType.items), "}"],
            (classType) => {
                const name = this.nameForNamedType(classType);
                return this._definedTypes.has(classType)
                    ? name
                    : defined(this._abstractNames.get(name));
            },
            (mapType) => ["Dict{String, ", this.juliaType(mapType.values), "}"],
            (enumType) => this.nameForNamedType(enumType),
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null) return this.nullableType(nullable);
                // Julia has no recursive unions, but a struct in between helps.
                return this._definedTypes.has(unionType)
                    ? this.nameForNamedType(unionType)
                    : "Any";
            },
            (transformedStringType) => {
                switch (transformedStringType.kind) {
                    case "date":
                        return "Date";
                    case "uuid":
                        return "UUID";
                    default:
                        return panic(
                            `Transformed string type ${transformedStringType.kind} not supported`,
                        );
                }
            },
        );
    }

    private nullableType(t: Type): Sourcelike {
        return t.isNullable || t.kind === "any"
            ? this.juliaType(t)
            : ["Union{Nothing, ", this.juliaType(t), "}"];
    }

    private propertyType(p: ClassProperty): Sourcelike {
        return p.isOptional
            ? this.nullableType(p.type)
            : this.juliaType(p.type);
    }

    private useMethods(t: Type): void {
        if (t instanceof UnionType) {
            const nullable = nullableFromUnion(t);
            if (nullable !== null) {
                this._usedMethods.add("nullable");
                this.useMethods(nullable);
            } else if (!this._definedTypes.has(t)) {
                this._usedMethods.add("any");
            }
        } else if (t instanceof ArrayType) {
            this._usedMethods.add("array");
            this.useMethods(t.items);
        } else if (t instanceof MapType) {
            this._usedMethods.add("map");
            this.useMethods(t.values);
        } else if (t.kind in basicMethods) {
            this._usedMethods.add(t.kind as BasicMethod);
        }
    }

    /** Converts parsed JSON to the type. */
    private fromJSON(t: Type, e: Sourcelike, isOptional = false): Sourcelike {
        if (t.kind === "any") return e;
        this.useMethods(t);
        if (isOptional && !t.isNullable) this._usedMethods.add("nullable");
        const type = isOptional ? this.nullableType(t) : this.juliaType(t);
        return ["from_json(", type, ", ", e, ")"];
    }

    private emitStruct(c: ClassType, className: Name): void {
        const abstractName = this.isForwardDeclaredType(c)
            ? this._abstractNames.get(className)
            : undefined;
        const supertype =
            abstractName ??
            (this._options.justTypes ? undefined : "JSONObject");
        // Julia has only one instance of an immutable struct that can't hold
        // anything but `nothing`, and JSON.jl then doesn't read the JSON.
        const isSingleton = Array.from(c.getProperties().values()).every(
            (property) => property.type.kind === "null",
        );
        const header = [
            isSingleton && !this._options.justTypes ? "mutable " : "",
            "struct ",
            className,
            supertype === undefined ? "" : [" <: ", supertype],
        ];

        this._definedTypes.add(c);
        this.emitDescription(this.descriptionForType(c));
        if (c.getProperties().size === 0) {
            this.emitLine(header, " end");
        } else {
            this.emitBlock(["Base.@kwdef ", header], () =>
                this.forEachClassProperty(c, "none", (name, jsonName, p) => {
                    this.emitDescription(
                        this.descriptionForClassProperty(c, jsonName),
                    );
                    this.emitLine(
                        name,
                        "::",
                        this.propertyType(p),
                        p.isOptional ? " = nothing" : "",
                    );
                }),
            );
        }

        if (this._options.justTypes) return;
        this.emitStructFromJSON(c, className);
        this.emitStructToJSON(c, className);
        if (abstractName !== undefined) {
            this.ensureBlankLine();
            this.emitLine(
                "from_json(::Type{",
                abstractName,
                "}, json) = from_json(",
                className,
                ", json)",
            );
        }
    }

    private emitStructFromJSON(c: ClassType, className: Name): void {
        this.ensureBlankLine();
        if (c.getProperties().size === 0) {
            this.emitLine(
                "from_json(::Type{",
                className,
                "}, ::AbstractDict) = ",
                className,
                "()",
            );
            return;
        }

        this.emitLine(
            "from_json(::Type{",
            className,
            "}, json::AbstractDict) = ",
            className,
            "(",
        );
        this.indent(() =>
            this.forEachClassProperty(c, "none", (name, jsonName, p) => {
                const key = stringLiteral(jsonName);
                this.emitLine(
                    name,
                    " = ",
                    this.fromJSON(
                        p.type,
                        p.isOptional
                            ? `get(json, ${key}, nothing)`
                            : `json[${key}]`,
                        p.isOptional,
                    ),
                    ",",
                );
            }),
        );
        this.emitLine(")");
    }

    private emitStructToJSON(c: ClassType, className: Name): void {
        this.ensureBlankLine();
        if (c.getProperties().size === 0) {
            this.emitLine(
                "JSON.lower(::",
                className,
                ") = JSON.Object{String, Any}()",
            );
            return;
        }

        this.emitLine(
            "JSON.lower(x::",
            className,
            ") = JSON.Object{String, Any}(",
        );
        this.indent(() =>
            this.forEachClassProperty(c, "none", (name, jsonName, p) =>
                this.emitLine(
                    stringLiteral(jsonName),
                    " => ",
                    p.isOptional
                        ? ["something(x.", name, ", JSON.Omit())"]
                        : ["x.", name],
                    ",",
                ),
            ),
        );
        this.emitLine(")");
    }

    private emitInvalid(name: Name): void {
        this.emitLine(
            'throw(ArgumentError("Invalid ',
            name,
            ': $(repr(json))"))',
        );
    }

    private emitEnum(e: EnumType, enumName: Name): void {
        this.emitDescription(this.descriptionForType(e));
        this.emitBlock(["@enum ", enumName, " begin"], () =>
            this.forEachEnumCase(e, "none", (name) => this.emitLine(name)),
        );
        if (this._options.justTypes) return;

        this.ensureBlankLine();
        this.emitBlock(
            ["function from_json(::Type{", enumName, "}, json::String)"],
            () => {
                this.forEachEnumCase(e, "none", (name, jsonName) =>
                    this.emitLine(
                        "json == ",
                        stringLiteral(jsonName),
                        " && return ",
                        name,
                    ),
                );
                this.emitInvalid(enumName);
            },
        );

        this.ensureBlankLine();
        // Without the style, JSON.jl would use its own method for enums.
        this.emitBlock(
            ["function JSON.lower(::JSON.JSONStyle, x::", enumName, ")"],
            () =>
                this.forEachEnumCase(e, "none", (name, jsonName, position) => {
                    const isLast = position === "last" || position === "only";
                    this.emitLine(
                        isLast ? "" : ["x == ", name, " && "],
                        "return ",
                        stringLiteral(jsonName),
                    );
                }),
        );

        this.ensureBlankLine();
        this.emitLine(
            "JSON.lift(::Type{",
            enumName,
            "}, json::String) = from_json(",
            enumName,
            ", json)",
        );
    }

    private emitUnion(u: UnionType, unionName: Name): void {
        this.emitDescription(this.descriptionForType(u));
        const members = Array.from(u.members).sort(
            (a, b) => Number(b.kind === "null") - Number(a.kind === "null"),
        );
        this.emitLine(
            "const ",
            unionName,
            " = Union{",
            members.map((t, i) => [i === 0 ? "" : ", ", this.juliaType(t)]),
            "}",
        );
        const key = this.unionKey(u);
        if (!this._options.justTypes && !this._unionsWithMethod.has(key)) {
            this._unionsWithMethod.add(key);
            this.emitUnionFromJSON(u, unionName);
        }

        this._definedTypes.add(u);
    }

    /** The same for unions with the same members. */
    private unionKey(u: UnionType): string {
        const typeKey = (t: Type): string => {
            if (t instanceof ArrayType) return `[${typeKey(t.items)}]`;
            if (t instanceof MapType) return `{${typeKey(t.values)}}`;
            if (t instanceof UnionType) {
                return nullableFromUnion(t) !== null ||
                    this._definedTypes.has(t)
                    ? this.unionKey(t)
                    : "any";
            }

            return isNamedType(t) ? `${t.kind} ${t.index}` : t.kind;
        };
        return `(${Array.from(u.members, typeKey).sort().join(" | ")})`;
    }

    private emitUnionFromJSON(u: UnionType, unionName: Name): void {
        const [hasNull, nonNulls] = removeNullFromUnion(u, true);
        const members = Array.from(nonNulls);

        const emitCase = (jsonType: string, value: Sourcelike): void =>
            this.emitLine("json isa ", jsonType, " && return ", value);

        this.ensureBlankLine();
        this.emitBlock(
            ["function from_json(::Type{", unionName, "}, json)"],
            () => {
                if (hasNull !== null) emitCase("Nothing", "nothing");

                const discriminated = discriminatedUnionForType(u);
                if (discriminated !== undefined) {
                    const { property, values } = discriminated;
                    this.emitBlock("if json isa AbstractDict", () => {
                        this.emitLine(
                            "tag = get(json, ",
                            stringLiteral(property),
                            ", nothing)",
                        );
                        for (const [c, value] of values) {
                            this.emitLine(
                                "tag == ",
                                stringLiteral(value),
                                " && return ",
                                this.fromJSON(c, "json"),
                            );
                        }
                    });
                    this.emitInvalid(unionName);
                    return;
                }

                for (const t of members) {
                    switch (t.kind) {
                        case "bool":
                            emitCase("Bool", "json");
                            break;
                        case "integer":
                            emitCase("Int64", "json");
                            break;
                        case "double":
                            emitCase(
                                "Union{Int64, BigInt, Float64, BigFloat}",
                                "Float64(json)",
                            );
                            break;
                        case "array":
                            emitCase(
                                "AbstractVector",
                                this.fromJSON(t, "json"),
                            );
                            break;
                        case "class":
                        case "map":
                            emitCase("AbstractDict", this.fromJSON(t, "json"));
                            break;
                        default:
                            if (!stringKinds.includes(t.kind)) {
                                panic(`Unexpected type ${t.kind} in union`);
                            }
                    }
                }

                this.emitStringCases(
                    stringKinds.flatMap((kind) =>
                        members.filter((t) => t.kind === kind),
                    ),
                    emitCase,
                );
                this.emitInvalid(unionName);
            },
        );
    }

    private emitStringCases(
        strings: Type[],
        emitCase: (jsonType: string, value: Sourcelike) => void,
    ): void {
        const value = (t: Type): Sourcelike =>
            t.kind === "string" ? "json" : this.fromJSON(t, "json");
        // All but the last one can fail.
        const last = strings.pop();
        if (last === undefined) return;
        for (const t of strings) {
            this.emitBlock("if json isa String", () => {
                this.emitLine("try");
                this.indent(() => this.emitLine("return ", value(t)));
                this.emitLine("catch");
                this.emitLine("end");
            });
        }

        emitCase("String", value(last));
    }

    private get haveStructs(): boolean {
        return Array.from(this.typeGraph.allTypesUnordered()).some(
            (t) => t instanceof ClassType,
        );
    }

    private emitUsage(): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
            return;
        }

        if (this._options.justTypes) return;

        this.emitUsageGuide(
            this.topLevelExamples((t, name) => {
                const variable = modifySource(snakeCase, name);
                const value =
                    t instanceof ClassType
                        ? ["JSON.parse(text, ", name, ")"]
                        : ["from_json(", name, ", JSON.parse(text))"];
                return [
                    [variable, " = ", ...value],
                    ["text = JSON.json(", variable, ")"],
                ];
            }),
            ["JSON.jl 1.3 or newer"],
        );
    }

    private emitUsings(): void {
        const kinds = new Set(
            Array.from(this.typeGraph.allTypesUnordered(), (t) => t.kind),
        );
        if (kinds.has("date")) this.emitLine("using Dates: Date");
        if (!this._options.justTypes) this.emitLine("using JSON");
        if (kinds.has("uuid")) this.emitLine("using UUIDs: UUID");
    }

    private emitTypes(): void {
        const { justTypes } = this._options;
        if (!justTypes && this.haveStructs) {
            this.emitLine("abstract type JSONObject end");
            this.ensureBlankLine();
        }

        // Unions that are part of a cycle come right after the abstract types
        // of the structs in the cycle, and refer to those.
        const forwardUnions: UnionType[] = [];
        const emitForwardUnions = (): void => {
            for (const u of forwardUnions.splice(0)) {
                this.ensureBlankLine();
                this.emitUnion(u, this.nameForNamedType(u));
            }
        };

        this.forEachDeclaration("interposing", ({ kind, type }) => {
            const name = this.nameForNamedType(type);
            if (kind === "forward") {
                if (type instanceof UnionType) {
                    forwardUnions.push(type);
                } else {
                    this.emitLine(
                        "abstract type ",
                        defined(this._abstractNames.get(name)),
                        justTypes ? "" : " <: JSONObject",
                        " end",
                    );
                }

                return;
            }

            emitForwardUnions();
            if (this._definedTypes.has(type)) return;
            this.ensureBlankLine();
            if (type instanceof ClassType) {
                this.emitStruct(type, name);
            } else if (type instanceof EnumType) {
                this.emitEnum(type, name);
            } else if (type instanceof UnionType) {
                this.emitUnion(type, name);
            }
        });

        this.ensureBlankLine();
        this.forEachTopLevel(
            "interposing",
            (t, name) => {
                this.emitDescription(this.descriptionForType(t));
                this.emitLine("const ", name, " = ", this.juliaType(t));
                this.useMethods(t);
            },
            (t) => !this.isDeclared(t),
        );
    }

    private emitBasicMethods(): void {
        this.ensureBlankLine();
        for (const [kind, method] of Object.entries(basicMethods)) {
            if (this._usedMethods.has(kind as BasicMethod)) {
                this.emitLine(method);
            }
        }

        if (!this.haveStructs) return;
        this.ensureBlankLine();
        this.emitLine("# Makes `JSON.parse(text, T)` use `from_json`");
        this.emitLine(
            "JSON.lift(::Type{T}, json) where {T <: JSONObject} = from_json(T, json)",
        );
        this.emitLine(
            "StructUtils.structlike(::StructUtils.StructStyle, ::Type{<:JSONObject}) = false",
        );
    }

    protected emitSourceStructure(): void {
        this.emitUsage();
        this.ensureBlankLine();
        // Julia code isn't indented in modules.
        for (const name of this._modules) {
            this.emitLine("module ", name);
            this.ensureBlankLine();
        }

        this.emitUsings();
        this.ensureBlankLine();
        this.emitTypes();
        if (!this._options.justTypes) this.emitBasicMethods();

        for (const name of [...this._modules].reverse()) {
            this.ensureBlankLine();
            this.emitLine("end # module ", name);
        }
    }
}
