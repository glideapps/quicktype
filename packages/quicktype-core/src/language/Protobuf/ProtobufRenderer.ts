import {
    ConvenienceRenderer,
    type ForbiddenWordsInfo,
    inferredNameOrder,
} from "../../ConvenienceRenderer.js";
import {
    DependencyName,
    FixedName,
    type Name,
    Namespace,
    type Namer,
} from "../../Naming.js";
import type { RenderContext } from "../../Renderer.js";
import type { OptionValues } from "../../RendererOptions/index.js";
import type { Sourcelike } from "../../Source.js";
import { stringEscape, utf16StringEscape } from "../../support/Strings.js";
import { defined, panic } from "../../support/Support.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import {
    ArrayType,
    type ClassProperty,
    type ClassType,
    EnumType,
    MapType,
    type ObjectType,
    type Type,
    UnionType,
    discriminatedUnionForType,
} from "../../Type/index.js";
import {
    matchType,
    nullableFromUnion,
    removeNullFromUnion,
} from "../../Type/TypeUtils.js";

import type { protobufOptions } from "./language.js";
import {
    defaultJsonName,
    enumValueNamingFunction,
    fieldNamingFunction,
    isValidJsonName,
    typeNamingFunction,
    uniqueEnumCaseNames,
    uniqueFieldNames,
    unspecifiedCase,
} from "./utils.js";

const oneofName = "value";

const wrapperNameOrder = inferredNameOrder + 10;

const wellKnownTypeImports = {
    "google.protobuf.Timestamp": "google/protobuf/timestamp.proto",
    "google.protobuf.Value": "google/protobuf/struct.proto",
} as const;

type WellKnownType = keyof typeof wellKnownTypeImports;

/**
 * A message that we need because Protobuf doesn't allow lists and maps inside
 * of lists, maps and oneofs, nor `null` inside of lists and maps.
 */
interface Wrapper {
    name: Name;
    /** An array, a map, or a type that can be null. */
    type: Type;
}

function nonNullType(t: Type): Type {
    return t instanceof UnionType ? (nullableFromUnion(t) ?? t) : t;
}

function isRepeated(t: Type): boolean {
    return t instanceof ArrayType || t instanceof MapType;
}

/** Whether we can tell apart an absent value from a default value. */
function hasPresence(t: Type): boolean {
    return !["bool", "integer", "double", "string", "enum"].includes(t.kind);
}

export class ProtobufRenderer extends ConvenienceRenderer {
    private readonly _wrappers = new Map<string, Wrapper>();

    private readonly _unspecifiedNames = new Map<Type, Name>();

    // For each object, enum and discriminated union
    private readonly _uniqueNames = new Map<
        Type,
        ReadonlyMap<string, string>
    >();

    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<typeof protobufOptions>,
    ) {
        super(targetLanguage, renderContext);
    }

    protected get commentLineStart(): string {
        return "// ";
    }

    protected makeNamedTypeNamer(): Namer {
        return typeNamingFunction;
    }

    protected namerForObjectProperty(): Namer {
        return fieldNamingFunction;
    }

    protected makeUnionMemberNamer(): Namer {
        return fieldNamingFunction;
    }

    protected makeEnumCaseNamer(): Namer {
        return enumValueNamingFunction;
    }

    private uniqueName(
        t: Type,
        original: string,
        makeNames: () => ReadonlyMap<string, string>,
    ): string {
        let names = this._uniqueNames.get(t);
        if (names === undefined) {
            names = makeNames();
            this._uniqueNames.set(t, names);
        }

        return defined(names.get(original));
    }

    protected makeNameForProperty(
        o: ObjectType,
        className: Name,
        p: ClassProperty,
        jsonName: string,
        assignedName: string | undefined,
    ): Name | undefined {
        if (assignedName !== undefined) {
            return super.makeNameForProperty(
                o,
                className,
                p,
                jsonName,
                assignedName,
            );
        }

        return new FixedName(
            this.uniqueName(o, jsonName, () =>
                uniqueFieldNames(o.getProperties().keys()),
            ),
        );
    }

    protected forbiddenForUnionMembers(): ForbiddenWordsInfo {
        return { names: [oneofName], includeGlobalForbidden: false };
    }

    protected proposeUnionMemberName(
        u: UnionType,
        unionName: Name,
        fieldType: Type,
        lookup: (n: Name) => string,
    ): string {
        const values = discriminatedUnionForType(u)?.values;
        if (values !== undefined) {
            const value = defined(values.get(fieldType as ObjectType));
            return this.uniqueName(u, value, () =>
                uniqueFieldNames(values.values(), [oneofName]),
            );
        }

        const name = super.proposeUnionMemberName(
            u,
            unionName,
            fieldType,
            lookup,
        );
        // Names such as `string` and `bool` would be confusing.
        if (fieldType.isPrimitive()) return `${name}_value`;
        // We call wrappers for arrays lists.
        return fieldType instanceof ArrayType
            ? name.replace(/_array$/, "_list")
            : name;
    }

    // Enum values are siblings of their enum, not children of it.
    protected get enumCasesInGlobalNamespace(): boolean {
        return true;
    }

    protected makeNameForEnumCase(
        e: EnumType,
        enumName: Name,
        caseName: string,
        assignedName: string | undefined,
    ): Name {
        const { order } = super.makeNameForEnumCase(
            e,
            enumName,
            caseName,
            assignedName,
        );
        const suffix =
            assignedName ??
            this.uniqueName(e, caseName, () => uniqueEnumCaseNames(e.cases));
        return new DependencyName(
            enumValueNamingFunction,
            order,
            (lookup) => `${lookup(enumName)}_${suffix}`,
        );
    }

    protected makeNamedTypeDependencyNames(
        t: Type,
        name: Name,
    ): DependencyName[] {
        if (!(t instanceof EnumType)) return [];

        const unspecifiedName = new DependencyName(
            enumValueNamingFunction,
            name.order,
            (lookup) => `${lookup(name)}_${unspecifiedCase}`,
        );
        this._unspecifiedNames.set(t, unspecifiedName);
        return [unspecifiedName];
    }

    protected setUpNaming(): ReadonlySet<Namespace> {
        const namespaces = super.setUpNaming();
        // Types from the input get to pick their names first.
        const wrapperNamespace = new Namespace(
            "wrappers",
            undefined,
            namespaces,
            [],
        );

        const visited = new Set<Type>();
        const addElement = (t: Type): void => {
            if (this.needsWrapper(t)) {
                const key = this.wrapperKey(t);
                if (!this._wrappers.has(key)) {
                    const name = new DependencyName(
                        typeNamingFunction,
                        wrapperNameOrder,
                        (lookup) => this.proposeWrapperName(t, lookup),
                    );
                    this._wrappers.set(key, {
                        name: wrapperNamespace.add(name),
                        type: t,
                    });
                }
            }

            const nonNull = nonNullType(t);
            if (nonNull !== t) {
                addElement(nonNull);
            } else {
                addField(t);
            }
        };

        const addField = (t: Type): void => {
            if (visited.has(t)) return;
            visited.add(t);

            const nonNull = nonNullType(t);
            if (nonNull instanceof ArrayType) {
                addElement(nonNull.items);
            } else if (nonNull instanceof MapType) {
                addElement(nonNull.values);
            } else if (nonNull instanceof UnionType) {
                for (const member of nonNull.members) addElement(member);
            } else {
                for (const child of nonNull.getChildren()) addField(child);
            }
        };

        for (const t of this.topLevels.values()) {
            // A top level that can be null is a wrapper itself.
            const nonNull = nonNullType(t);
            if (nonNull !== t) {
                addElement(nonNull);
            } else {
                addField(t);
            }
        }

        return new Set([...namespaces, wrapperNamespace]);
    }

    /** Whether a type can't be directly in a list, map or oneof. */
    private needsWrapper(t: Type): boolean {
        return isRepeated(t) || nonNullType(t) !== t;
    }

    /** Types that we can represent with the same wrapper have the same key. */
    private wrapperKey(t: Type, parents: readonly Type[] = []): string {
        const parentIndex = parents.indexOf(t);
        if (parentIndex >= 0) return `^${parents.length - parentIndex}`;

        const keyFor = (child: Type): string =>
            this.wrapperKey(child, [...parents, t]);
        if (t instanceof ArrayType) return `list(${keyFor(t.items)})`;
        if (t instanceof MapType) return `map(${keyFor(t.values)})`;
        const nonNull = nonNullType(t);
        if (nonNull !== t) return `nullable(${keyFor(nonNull)})`;
        return t.isPrimitive() ? t.kind : `#${t.index}`;
    }

    private proposeWrapperName(
        t: Type,
        lookup: (n: Name) => string,
        parents: readonly Type[] = [],
    ): string {
        if (parents.includes(t)) return "nested";

        const nameFor = (child: Type): string =>
            this.proposeWrapperName(child, lookup, [...parents, t]);
        if (t instanceof ArrayType) return `${nameFor(t.items)}_list`;
        if (t instanceof MapType) return `${nameFor(t.values)}_map`;
        const nonNull = nonNullType(t);
        if (nonNull !== t) return `nullable_${nameFor(nonNull)}`;

        switch (t.kind) {
            case "any":
            case "null":
                return "value";
            case "date-time":
                return "timestamp";
            case "integer":
                return "int64";
            case "bool":
            case "double":
            case "string":
                return t.kind;
            default:
                return lookup(this.nameForNamedType(t));
        }
    }

    /** The type for something that isn't directly a list or map. */
    private singularType(t: Type): Sourcelike {
        const value: WellKnownType = "google.protobuf.Value";
        const timestamp: WellKnownType = "google.protobuf.Timestamp";
        return matchType<Sourcelike>(
            t,
            (_anyType) => value,
            (_nullType) => value,
            (_boolType) => "bool",
            (_integerType) => "int64",
            (_doubleType) => "double",
            (_stringType) => "string",
            (_arrayType) => panic("Lists need a repeated field"),
            (classType) => this.nameForNamedType(classType),
            (_mapType) => panic("Maps need a map field"),
            (enumType) => this.nameForNamedType(enumType),
            (unionType) => this.nameForNamedType(unionType),
            (transformedStringType) =>
                transformedStringType.kind === "date-time"
                    ? timestamp
                    : "string",
        );
    }

    /** The type for something in a list, map or oneof. */
    private elementType(t: Type): Sourcelike {
        if (!this.needsWrapper(t)) return this.singularType(t);
        return defined(this._wrappers.get(this.wrapperKey(t))).name;
    }

    private fieldType(t: Type, isOptional: boolean): Sourcelike {
        const nonNull = nonNullType(t);
        if (nonNull instanceof ArrayType) {
            return ["repeated ", this.elementType(nonNull.items)];
        }

        if (nonNull instanceof MapType) {
            return ["map<string, ", this.elementType(nonNull.values), ">"];
        }

        const type = this.singularType(nonNull);
        if ((isOptional || nonNull !== t) && !hasPresence(nonNull)) {
            return ["optional ", type];
        }

        return type;
    }

    private emitBlock(line: Sourcelike, f: () => void): void {
        this.emitLine(line, " {");
        this.indent(f);
        this.emitLine("}");
    }

    /** Ends a line with what we can't represent in Protobuf. */
    private jsonStringComment(s: string): Sourcelike[] {
        return ['; // "', utf16StringEscape(s), '"'];
    }

    private emitMessage(c: ClassType, name: Name): void {
        this.emitDescription(this.descriptionForType(c));
        if (c.getProperties().size === 0) {
            this.emitLine("message ", name, " {}");
            return;
        }

        this.emitBlock(["message ", name], () => {
            let fieldNumber = 1;
            this.forEachClassProperty(c, "none", (fieldName, jsonName, p) => {
                this.emitDescription(
                    this.descriptionForClassProperty(c, jsonName),
                );
                const needsJsonName =
                    defaultJsonName(this.sourcelikeToString(fieldName)) !==
                    jsonName;
                this.emitLine(
                    this.fieldType(p.type, p.isOptional),
                    " ",
                    fieldName,
                    " = ",
                    fieldNumber.toString(),
                    ...(!needsJsonName
                        ? [";"]
                        : isValidJsonName(jsonName)
                          ? [' [json_name = "', stringEscape(jsonName), '"];']
                          : this.jsonStringComment(jsonName)),
                );
                fieldNumber += 1;
                // Protobuf reserves these numbers for itself.
                if (fieldNumber === 19000) fieldNumber = 20000;
            });
        });
    }

    private emitEnum(e: EnumType, name: Name): void {
        this.emitDescription(this.descriptionForType(e));
        this.emitBlock(["enum ", name], () => {
            this.emitLine(defined(this._unspecifiedNames.get(e)), " = 0;");
            let value = 1;
            this.forEachEnumCase(e, "none", (caseName, jsonName) => {
                this.emitLine(
                    caseName,
                    " = ",
                    value.toString(),
                    ...this.jsonStringComment(jsonName),
                );
                value += 1;
            });
        });
    }

    private emitUnion(u: UnionType, name: Name): void {
        const [, nonNulls] = removeNullFromUnion(u);
        this.emitDescription(this.descriptionForType(u));
        this.emitBlock(["message ", name], () => {
            this.emitBlock(["oneof ", oneofName], () => {
                let fieldNumber = 1;
                this.forEachUnionMember(
                    u,
                    nonNulls,
                    "none",
                    null,
                    (fieldName, t) => {
                        this.emitLine(
                            this.elementType(t),
                            " ",
                            fieldName,
                            " = ",
                            fieldNumber.toString(),
                            ";",
                        );
                        fieldNumber += 1;
                    },
                );
            });
        });
    }

    private emitWrapper(t: Type, name: Name): void {
        const nonNull = nonNullType(t);
        let description = "Wraps a value.";
        let field: Sourcelike;
        if (nonNull !== t) {
            description = "Wraps a value that can be null.";
            // An empty list isn't `null`, so lists need their own wrapper here.
            const type = this.elementType(nonNull);
            field = [hasPresence(nonNull) ? "" : "optional ", type, " value"];
        } else if (t instanceof ArrayType) {
            description = "Wraps a list.";
            field = [this.fieldType(t, false), " items"];
        } else if (t instanceof MapType) {
            description = "Wraps a map.";
            field = [this.fieldType(t, false), " entries"];
        } else {
            field = [this.fieldType(t, false), " value"];
        }

        this.emitCommentLines([description]);
        this.emitBlock(["message ", name], () => this.emitLine(field, " = 1;"));
    }

    private emitHeader(): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
        } else {
            this.emitUsageGuide(
                ["protoc --java_out=. file.proto"],
                [],
                "To generate code",
            );
            this.emitCommentLines([
                "",
                "Once you've stored or sent messages, don't renumber their fields.",
            ]);
        }

        this.ensureBlankLine();
        this.emitLine('syntax = "proto3";');
        this.ensureBlankLine();
        if (this._options.packageName !== "") {
            this.emitLine("package ", this._options.packageName, ";");
            this.ensureBlankLine();
        }

        const types = this.typeGraph.allTypesUnordered();
        const kinds = new Set(Array.from(types, (t) => t.kind));
        if (kinds.has("any") || this.hasNullValue(types)) {
            this.emitImport("google.protobuf.Value");
        }

        if (kinds.has("date-time")) {
            this.emitImport("google.protobuf.Timestamp");
        }
    }

    /** Whether something other than a union has the type `null`. */
    private hasNullValue(types: ReadonlySet<Type>): boolean {
        const isNull = (t: Type): boolean => t.kind === "null";
        return (
            Array.from(this.topLevels.values()).some(isNull) ||
            Array.from(types).some(
                (t) =>
                    !(t instanceof UnionType) &&
                    Array.from(t.getChildren()).some(isNull),
            )
        );
    }

    private emitImport(type: WellKnownType): void {
        this.emitLine('import "', wellKnownTypeImports[type], '";');
    }

    protected emitSourceStructure(): void {
        this.emitHeader();

        this.forEachTopLevel(
            "leading-and-interposing",
            (t, name) => {
                this.emitDescription(this.descriptionForType(t));
                this.emitWrapper(t, name);
            },
            (t) => this.namedTypeToNameForTopLevel(t) === undefined,
        );
        this.forEachNamedType(
            "leading-and-interposing",
            (c: ClassType, name: Name) => this.emitMessage(c, name),
            (e, name) => this.emitEnum(e, name),
            (u, name) => this.emitUnion(u, name),
        );
        for (const { type, name } of this._wrappers.values()) {
            this.ensureBlankLine();
            this.emitWrapper(type, name);
        }
    }
}
