import { arrayIntercalate } from "collection-utils";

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
import { type Sourcelike, maybeAnnotated, modifySource } from "../../Source.js";
import { camelCase } from "../../support/Strings.js";
import { assert } from "../../support/Support.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import { followTargetType } from "../../Transformers.js";
import {
    type ClassProperty,
    type ClassType,
    type EnumType,
    type Type,
    UnionType,
} from "../../Type/index.js";
import {
    directlyReachableSingleNamedType,
    matchCompoundType,
    matchType,
    nullableFromUnion,
    removeNullFromUnion,
} from "../../Type/TypeUtils.js";

import type { cSharpOptions } from "./language.js";
import {
    AccessModifier,
    csTypeForTransformedStringType,
    isValueType,
    namingFunction,
    namingFunctionKeep,
    noFollow,
} from "./utils.js";

const objectMemberNames = [
    "ToString",
    "GetHashCode",
    "Finalize",
    "Equals",
    "GetType",
    "MemberwiseClone",
    "ReferenceEquals",
];

export class CSharpRenderer extends ConvenienceRenderer {
    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _csOptions: OptionValues<typeof cSharpOptions>,
    ) {
        super(targetLanguage, renderContext);
    }

    protected forbiddenNamesForGlobalNamespace(): string[] {
        return [
            "QuickType",
            "Type",
            "System",
            "Console",
            "Exception",
            "DateTimeOffset",
            "DateTimeStyles",
            "Guid",
            "Uri",
            ...(this.hasRecords
                ? ["Clone", "EqualityContract", "PrintMembers", "ToString"]
                : []),
            // Every `union` has a `Value` property, which can't have the
            // same name as the type.
            ...(this.hasUnionTypes ? ["Value"] : []),
        ];
    }

    protected forbiddenForObjectProperties(
        _: ClassType,
        classNamed: Name,
    ): ForbiddenWordsInfo {
        return {
            names: [
                classNamed,
                ...objectMemberNames,
                ...(this.hasRecords
                    ? ["Clone", "EqualityContract", "PrintMembers"]
                    : []),
            ],
            includeGlobalForbidden: false,
        };
    }

    protected forbiddenForUnionMembers(
        _: UnionType,
        unionNamed: Name,
    ): ForbiddenWordsInfo {
        return {
            names: [unionNamed, ...objectMemberNames],
            includeGlobalForbidden: true,
        };
    }

    protected makeNamedTypeNamer(): Namer {
        return namingFunction;
    }

    protected namerForObjectProperty(): Namer {
        return this._csOptions.keepPropertyName
            ? namingFunctionKeep
            : namingFunction;
    }

    protected makeUnionMemberNamer(): Namer {
        return namingFunction;
    }

    protected makeEnumCaseNamer(): Namer {
        return namingFunction;
    }

    protected unionNeedsName(u: UnionType): boolean {
        return nullableFromUnion(u) === null;
    }

    protected namedTypeToNameForTopLevel(type: Type): Type | undefined {
        // If the top-level type doesn't contain any classes or unions
        // we have to define a class just for the `FromJson` method, in
        // emitFromJsonForTopLevel.
        return directlyReachableSingleNamedType(type);
    }

    protected emitBlock(f: () => void, semicolon = false): void {
        this.emitLine("{");
        this.indent(f);
        this.emitLine("}", semicolon ? ";" : "");
    }

    protected get doubleType(): string {
        return this._csOptions.useDecimal ? "decimal" : "double";
    }

    protected csType(
        t: Type,
        follow: (t: Type) => Type = followTargetType,
        withIssues = false,
    ): Sourcelike {
        const actualType = follow(t);
        return matchType<Sourcelike>(
            actualType,
            (_anyType) =>
                maybeAnnotated(
                    withIssues,
                    anyTypeIssueAnnotation,
                    this._csOptions.typeForAny,
                ),
            (_nullType) =>
                maybeAnnotated(
                    withIssues,
                    nullTypeIssueAnnotation,
                    this._csOptions.typeForAny,
                ),
            (_boolType) => "bool",
            (_integerType) => "long",
            (_doubleType) => this.doubleType,
            (_stringType) => "string",
            (arrayType) => {
                const itemsType = this.csType(
                    arrayType.items,
                    follow,
                    withIssues,
                );
                if (this._csOptions.useList) {
                    return ["List<", itemsType, ">"];
                } else {
                    return [itemsType, "[]"];
                }
            },
            (classType) => this.nameForNamedType(classType),
            (mapType) => [
                "Dictionary<string, ",
                this.csType(mapType.values, follow, withIssues),
                ">",
            ],
            (enumType) => this.nameForNamedType(enumType),
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null)
                    return this.nullableCSType(nullable, noFollow);
                return this.nameForNamedType(unionType);
            },
            (transformedStringType) =>
                csTypeForTransformedStringType(transformedStringType),
        );
    }

    protected nullableCSType(
        t: Type,
        follow: (t: Type) => Type = followTargetType,
        withIssues = false,
    ): Sourcelike {
        t = followTargetType(t);
        // A nullable union already renders with its own "?" through
        // csType's union case; unwrap it so the annotation is applied
        // exactly once.  Without this, an optional property whose type
        // is e.g. `string | null` would render as `string??` at C# 8
        // (and a nullable value-type union as `long??` at any version).
        if (t instanceof UnionType) {
            const nullable = nullableFromUnion(t);
            if (nullable !== null) {
                t = followTargetType(nullable);
            }
        }

        const csType = this.csType(t, follow, withIssues);
        if (isValueType(t) || this._csOptions.version >= 8) {
            return [csType, "?"];
        } else {
            return csType;
        }
    }

    /** `typeof` doesn't allow a nullable reference type, such as `string?`. */
    protected typeofExpression(t: Type): Sourcelike {
        const nullable = t instanceof UnionType ? nullableFromUnion(t) : null;
        return [
            "typeof(",
            this.csType(
                nullable !== null && !isValueType(followTargetType(nullable))
                    ? nullable
                    : t,
            ),
            ")",
        ];
    }

    protected baseclassForType(_t: Type): Sourcelike | undefined {
        return undefined;
    }

    /** Records need C# 9, and can't inherit from a class. */
    private get hasRecords(): boolean {
        return (
            this._csOptions.useRecords &&
            this._csOptions.version >= 9 &&
            this._csOptions.baseclass === undefined
        );
    }

    /** Keyword for named object types. */
    protected get objectTypeKind(): string {
        return this.hasRecords ? "record" : "class";
    }

    /** C# 15 has `union` types.  Before that, unions are structs. */
    protected get hasUnionTypes(): boolean {
        return this._csOptions.version >= 15;
    }

    protected get unionTypeKind(): string {
        return this.hasUnionTypes ? "union" : "struct";
    }

    /** `required` properties need C# 11. */
    protected get hasRequiredProperties(): boolean {
        return this._csOptions.version >= 11;
    }

    /** An expression that makes a union from the value of one of its members. */
    protected unionInstance(
        u: UnionType,
        member: Type,
        value: Sourcelike,
    ): Sourcelike {
        const unionName = this.nameForNamedType(u);
        if (member.kind === "null") {
            return this.hasUnionTypes
                ? ["default(", unionName, ")"]
                : ["new ", unionName, " { }"];
        }

        if (this.hasUnionTypes) {
            return ["new ", unionName, "(", value, ")"];
        }

        const memberName = this.nameForUnionMember(u, member);
        return ["new ", unionName, " { ", memberName, " = ", value, " }"];
    }

    /**
     * An expression that tests which member a union holds, and one for the
     * member's value if the test succeeds.
     */
    protected unionMemberMatch(
        u: UnionType,
        member: Type,
        variable: Sourcelike,
    ): { test: Sourcelike; value: Sourcelike } {
        if (member.kind === "null") {
            return {
                test: this.hasUnionTypes
                    ? [variable, " is null"]
                    : [variable, ".IsNull"],
                value: "null",
            };
        }

        const memberName = this.nameForUnionMember(u, member);
        if (this.hasUnionTypes) {
            const value = [modifySource(camelCase, memberName), "Value"];
            return {
                test: [variable, " is ", this.csType(member), " ", value],
                value,
            };
        }

        const field = [variable, ".", memberName];
        return {
            test: [field, " != null"],
            value: isValueType(member) ? [field, ".Value"] : field,
        };
    }

    protected emitType(
        description: string[] | undefined,
        accessModifier: AccessModifier,
        declaration: Sourcelike,
        name: Sourcelike,
        baseclass: Sourcelike | undefined,
        emitter: () => void,
    ): void {
        switch (accessModifier) {
            case AccessModifier.Public:
                declaration = ["public ", declaration];
                break;
            case AccessModifier.Internal:
                declaration = ["internal ", declaration];
                break;
            default:
                break;
        }

        this.emitDescription(description);
        if (baseclass === undefined) {
            this.emitLine(declaration, " ", name);
        } else {
            this.emitLine(declaration, " ", name, " : ", baseclass);
        }

        this.emitBlock(emitter);
    }

    protected attributesForProperty(
        _property: ClassProperty,
        _name: Name,
        _c: ClassType,
        _jsonName: string,
    ): Sourcelike[] | undefined {
        return undefined;
    }

    protected propertyDefinition(
        property: ClassProperty,
        name: Name,
        _c: ClassType,
        _jsonName: string,
    ): Sourcelike {
        const t = property.type;
        const csType = property.isOptional
            ? this.nullableCSType(t, followTargetType, true)
            : this.csType(t, followTargetType, true);

        const propertyArray = ["public "];

        if (this.hasRequiredProperties && !property.isOptional) {
            propertyArray.push("required ");
        }

        if (this._csOptions.virtual) propertyArray.push("virtual ");

        // Classes stay mutable.
        const setter = this.hasRecords ? "init" : "set";

        return [...propertyArray, csType, " ", name, ` { get; ${setter}; }`];
    }

    protected emitDescriptionBlock(lines: Sourcelike[]): void {
        // Doc comments are XML, so anything that could be mistaken
        // for markup must be escaped.
        const escapedLines = lines.map((line) =>
            this.sourcelikeToString(line)
                .replace(/&/g, "&amp;")
                .replace(/</g, "&lt;")
                .replace(/>/g, "&gt;"),
        );
        const start = "/// <summary>";
        if (this._csOptions.dense) {
            this.emitLine(start, escapedLines.join("; "), "</summary>");
        } else {
            this.emitCommentLines(escapedLines, {
                lineStart: "/// ",
                beforeComment: start,
                afterComment: "/// </summary>",
            });
        }
    }

    protected blankLinesBetweenAttributes(): boolean {
        return false;
    }

    private emitClassDefinition(c: ClassType, className: Name): void {
        this.emitType(
            this.descriptionForType(c),
            AccessModifier.Public,
            ["partial ", this.objectTypeKind],
            className,
            this.baseclassForType(c),
            () => {
                if (c.getProperties().size === 0) return;
                const blankLines = this.blankLinesBetweenAttributes()
                    ? "interposing"
                    : "none";
                const columns: Sourcelike[][] = [];
                let isFirstProperty = true;
                let previousDescription: string[] | undefined;
                this.forEachClassProperty(
                    c,
                    blankLines,
                    (name, jsonName, p) => {
                        const attributes = this.attributesForProperty(
                            p,
                            name,
                            c,
                            jsonName,
                        );
                        const description = this.descriptionForClassProperty(
                            c,
                            jsonName,
                        );
                        const property = this.propertyDefinition(
                            p,
                            name,
                            c,
                            jsonName,
                        );
                        if (attributes === undefined) {
                            if (
                                // Descriptions should be preceded by an empty line
                                (!isFirstProperty &&
                                    description !== undefined) ||
                                // If the previous property has a description, leave an empty line
                                previousDescription !== undefined
                            ) {
                                this.ensureBlankLine();
                            }

                            this.emitDescription(description);
                            this.emitLine(property);
                        } else if (
                            this._csOptions.dense &&
                            attributes.length > 0
                        ) {
                            const comment =
                                description === undefined
                                    ? ""
                                    : ` // ${description.join("; ")}`;
                            columns.push([attributes, " ", property, comment]);
                        } else {
                            this.emitDescription(description);
                            for (const attribute of attributes) {
                                this.emitLine(attribute);
                            }

                            this.emitLine(property);
                        }

                        isFirstProperty = false;
                        previousDescription = description;
                    },
                );
                if (columns.length > 0) {
                    this.emitTable(columns);
                }
            },
        );
    }

    private emitUnionDefinition(u: UnionType, unionName: Name): void {
        const nonNulls = removeNullFromUnion(u, true)[1];
        if (this.hasUnionTypes) {
            const caseTypes: Sourcelike[] = [];
            this.forEachUnionMember(u, nonNulls, "none", null, (_name, t) => {
                caseTypes.push(this.csType(t));
            });
            this.emitDescription(this.descriptionForType(u));
            this.emitLine(
                "public partial union ",
                unionName,
                "(",
                arrayIntercalate(", ", caseTypes),
                ");",
            );
            return;
        }

        this.emitType(
            this.descriptionForType(u),
            AccessModifier.Public,
            "partial struct",
            unionName,
            this.baseclassForType(u),
            () => {
                this.forEachUnionMember(
                    u,
                    nonNulls,
                    "none",
                    null,
                    (fieldName, t) => {
                        const csType = this.nullableCSType(t);
                        this.emitLine("public ", csType, " ", fieldName, ";");
                    },
                );
                this.ensureBlankLine();
                const nullTests: Sourcelike[] = Array.from(nonNulls).map(
                    (t) => [this.nameForUnionMember(u, t), " == null"],
                );
                this.ensureBlankLine();
                this.forEachUnionMember(
                    u,
                    nonNulls,
                    "none",
                    null,
                    (fieldName, t) => {
                        const csType = this.csType(t);
                        this.emitExpressionMember(
                            [
                                "public static implicit operator ",
                                unionName,
                                "(",
                                csType,
                                " ",
                                fieldName,
                                ")",
                            ],
                            [
                                "new ",
                                unionName,
                                " { ",
                                fieldName,
                                " = ",
                                fieldName,
                                " }",
                            ],
                        );
                    },
                );
                if (u.findMember("null") === undefined) return;
                this.emitExpressionMember(
                    "public bool IsNull",
                    arrayIntercalate(" && ", nullTests),
                    true,
                );
            },
        );
    }

    private emitEnumDefinition(e: EnumType, enumName: Name): void {
        const caseNames: Sourcelike[] = [];
        this.forEachEnumCase(e, "none", (name) => {
            if (caseNames.length > 0) caseNames.push(", ");
            caseNames.push(name);
        });
        this.emitDescription(this.descriptionForType(e));
        this.emitLine("public enum ", enumName, " { ", caseNames, " };");
    }

    protected emitExpressionMember(
        declare: Sourcelike,
        define: Sourcelike,
        isProperty = false,
    ): void {
        if (this._csOptions.version === 5) {
            this.emitLine(declare);
            this.emitBlock(() => {
                const stmt = ["return ", define, ";"];
                if (isProperty) {
                    this.emitLine("get");
                    this.emitBlock(() => this.emitLine(stmt));
                } else {
                    this.emitLine(stmt);
                }
            });
        } else {
            this.emitLine(declare, " => ", define, ";");
        }
    }

    protected emitTypeSwitch<T extends Sourcelike>(
        types: Iterable<T>,
        condition: (t: T) => Sourcelike,
        withBlock: boolean,
        withReturn: boolean,
        f: (t: T) => void,
    ): void {
        assert(!withReturn || withBlock, "Can only have return with block");
        for (const t of types) {
            this.emitLine("if (", condition(t), ")");
            if (withBlock) {
                this.emitBlock(() => {
                    f(t);
                    if (withReturn) {
                        this.emitLine("return;");
                    }
                });
            } else {
                this.indent(() => f(t));
            }
        }
    }

    protected emitUsing(ns: Sourcelike): void {
        this.emitLine("using ", ns, ";");
    }

    protected emitUsings(): void {
        for (const ns of ["System", "System.Collections.Generic"]) {
            this.emitUsing(ns);
        }
    }

    protected emitRequiredHelpers(): void {}

    private emitTypesAndSupport(): void {
        this.forEachObject(
            "leading-and-interposing",
            (c: ClassType, name: Name) => this.emitClassDefinition(c, name),
        );
        this.forEachEnum("leading-and-interposing", (e, name) =>
            this.emitEnumDefinition(e, name),
        );
        this.forEachUnion("leading-and-interposing", (u, name) =>
            this.emitUnionDefinition(u, name),
        );
        this.emitRequiredHelpers();
    }

    protected emitDefaultLeadingComments(): void {}

    protected emitDefaultFollowingComments(): void {}

    protected needNamespace(): boolean {
        return true;
    }

    protected emitSourceStructure(): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
        } else {
            this.emitDefaultLeadingComments();
        }

        this.ensureBlankLine();
        if (this.needNamespace() && this._csOptions.version >= 10) {
            this.emitLine("namespace ", this._csOptions.namespace, ";");
            this.ensureBlankLine();
            this.emitUsings();
            this.emitTypesAndSupport();
        } else if (this.needNamespace()) {
            this.emitLine("namespace ", this._csOptions.namespace);
            this.emitBlock(() => {
                this.emitUsings();
                this.emitTypesAndSupport();
            });
        } else {
            this.emitUsings();
            this.emitTypesAndSupport();
        }

        this.emitDefaultFollowingComments();
    }

    protected emitDependencyUsings(): void {
        let genericEmited = false;
        const ensureGenericOnce = () => {
            if (!genericEmited) {
                this.emitUsing("System.Collections.Generic");
                genericEmited = true;
            }
        };
        this.typeGraph.allTypesUnordered().forEach((_) => {
            matchCompoundType(
                _,
                (_arrayType) =>
                    this._csOptions.useList ? ensureGenericOnce() : undefined,
                (_classType) => {},
                (_mapType) => ensureGenericOnce(),
                (_objectType) => {},
                (_unionType) => {},
            );
        });
    }
}
