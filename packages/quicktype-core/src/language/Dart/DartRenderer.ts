import {
    anyTypeIssueAnnotation,
    nullTypeIssueAnnotation,
} from "../../Annotation.js";
import {
    minMaxItemsForType,
    minMaxLengthForType,
    minMaxValueForType,
    patternForType,
} from "../../attributes/Constraints.js";
import {
    ConvenienceRenderer,
    type ForbiddenWordsInfo,
} from "../../ConvenienceRenderer.js";
import { DependencyName, type Name, type Namer } from "../../Naming.js";
import type { RenderContext } from "../../Renderer.js";
import type { OptionValues } from "../../RendererOptions/index.js";
import { type Sourcelike, maybeAnnotated, modifySource } from "../../Source.js";
import { decapitalize, snakeCase } from "../../support/Strings.js";
import { defined } from "../../support/Support.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import {
    type ClassProperty,
    ClassType,
    EnumType,
    type Type,
    type UnionType,
    discriminatedUnionForType,
} from "../../Type/index.js";
import {
    directlyReachableSingleNamedType,
    matchType,
    nullableFromUnion,
} from "../../Type/TypeUtils.js";

import { keywords } from "./constants.js";
import type { dartOptions } from "./language.js";
import {
    enumCaseNamingFunction,
    propertyNamingFunction,
    stringEscape,
    typeNamingFunction,
} from "./utils.js";

interface TopLevelDependents {
    decoder: Name;
    encoder: Name;
}

export class DartRenderer extends ConvenienceRenderer {
    private readonly _gettersAndSettersForPropertyName = new Map<
        Name,
        [Name, Name]
    >();

    private _needEnumValues = false;

    private classCounter = 0;

    private classPropertyCounter = 0;

    private readonly _topLevelDependents = new Map<Name, TopLevelDependents>();

    private readonly _enumValues = new Map<EnumType, Name>();

    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<typeof dartOptions>,
    ) {
        super(targetLanguage, renderContext);
    }

    protected forbiddenNamesForGlobalNamespace(): readonly string[] {
        return keywords;
    }

    protected forbiddenForObjectProperties(
        _c: ClassType,
        _className: Name,
    ): ForbiddenWordsInfo {
        return {
            names: [
                "hashCode",
                "runtimeType",
                "toString",
                "noSuchMethod",
                ...(this._options.generateCopyWith ? ["copyWith"] : []),
            ],
            includeGlobalForbidden: true,
        };
    }

    protected makeNamedTypeNamer(): Namer {
        return typeNamingFunction;
    }

    protected namerForObjectProperty(): Namer {
        return propertyNamingFunction;
    }

    protected makeUnionMemberNamer(): Namer {
        return propertyNamingFunction;
    }

    protected makeEnumCaseNamer(): Namer {
        return enumCaseNamingFunction;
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

    // The code that these packages generate always calls `fromJson` and
    // `toJson`.
    private get usesJsonPackage(): boolean {
        return this._options.useFreezed || this._options.useJsonAnnotation;
    }

    private get codersUseMap(): boolean {
        return this._options.methodNamesWithMap && !this.usesJsonPackage;
    }

    protected get toJson(): string {
        return this.codersUseMap ? "toMap" : "toJson";
    }

    protected get fromJson(): string {
        return this.codersUseMap ? "fromMap" : "fromJson";
    }

    protected makeTopLevelDependencyNames(
        _t: Type,
        name: Name,
    ): DependencyName[] {
        const encoder = new DependencyName(
            propertyNamingFunction,
            name.order,
            (lookup) => `${lookup(name)}_toJson`,
        );
        const decoder = new DependencyName(
            propertyNamingFunction,
            name.order,
            (lookup) => `${lookup(name)}_fromJson`,
        );
        this._topLevelDependents.set(name, { encoder, decoder });
        return [encoder, decoder];
    }

    protected makeNamesForPropertyGetterAndSetter(
        _c: ClassType,
        _className: Name,
        _p: ClassProperty,
        _jsonName: string,
        name: Name,
    ): [Name, Name] {
        const getterName = new DependencyName(
            propertyNamingFunction,
            name.order,
            (lookup) => `get_${lookup(name)}`,
        );
        const setterName = new DependencyName(
            propertyNamingFunction,
            name.order,
            (lookup) => `set_${lookup(name)}`,
        );
        return [getterName, setterName];
    }

    protected makePropertyDependencyNames(
        c: ClassType,
        className: Name,
        p: ClassProperty,
        jsonName: string,
        name: Name,
    ): Name[] {
        const getterAndSetterNames = this.makeNamesForPropertyGetterAndSetter(
            c,
            className,
            p,
            jsonName,
            name,
        );
        this._gettersAndSettersForPropertyName.set(name, getterAndSetterNames);
        return getterAndSetterNames;
    }

    protected makeNamedTypeDependencyNames(
        t: Type,
        name: Name,
    ): DependencyName[] {
        if (!(t instanceof EnumType)) return [];
        const enumValue = new DependencyName(
            propertyNamingFunction,
            name.order,
            (lookup) => `${lookup(name)}_values`,
        );
        this._enumValues.set(t, enumValue);
        return [enumValue];
    }

    private usageExamples(t: Type, name: Name): Sourcelike[] {
        const variable = modifySource(decapitalize, name);
        const { codersInClass, methodNamesWithMap } = this._options;
        if (!codersInClass) {
            const { encoder, decoder } = defined(
                this._topLevelDependents.get(name),
            );
            return [
                ["final ", variable, " = ", decoder, "(json);"],
                ["final json = ", encoder, "(", variable, ");"],
            ];
        }

        // Only plain classes have coders for strings.
        if (!(t instanceof ClassType) || this.usesJsonPackage) {
            const decoded = this.fromDynamicExpression(
                t.isNullable,
                t,
                "jsonDecode(json)",
            );
            const encodable = this.toDynamicExpression(
                t.isNullable,
                t,
                variable,
            );
            return [
                ["final ", variable, " = ", decoded, ";"],
                ["final json = jsonEncode(", encodable, ");"],
            ];
        }

        const suffix = methodNamesWithMap ? "Json" : "RawJson";
        return [
            ["final ", variable, " = ", name, `.from${suffix}(json);`],
            ["final json = ", variable, `.to${suffix}();`],
        ];
    }

    protected emitFileHeader(): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
        }

        if (this._options.justTypes) return;

        if (this.leadingComments === undefined) {
            const examples = this.topLevelExamples((t, name) =>
                this.usageExamples(t, name),
            );
            this.emitUsageGuide(examples);
        }

        this.ensureBlankLine();

        if (this._options.useFreezed) {
            this.emitLine(
                "import 'package:freezed_annotation/freezed_annotation.dart';",
            );
        }

        if (this._options.useHive) {
            this.emitLine("import 'package:hive/hive.dart';");
        }

        if (this._options.useJsonAnnotation && !this._options.useFreezed) {
            // The freezed annotatation import already provides the import for json_annotation
            this.emitLine(
                "import 'package:json_annotation/json_annotation.dart';",
            );
        }

        this.emitLine("import 'dart:convert';");
        if (
            this._options.useFreezed ||
            this._options.useHive ||
            this._options.useJsonAnnotation
        ) {
            this.ensureBlankLine();
            const optionNameIsEmpty = this._options.partName.length === 0;
            // FIXME: This should use a `Name`, not `modifySource`
            const name = modifySource(
                snakeCase,
                optionNameIsEmpty
                    ? [...this.topLevels.keys()][0]
                    : this._options.partName,
            );
            if (this._options.useFreezed) {
                this.emitLine("part '", name, ".freezed.dart';");
            }

            if (!this._options.justTypes) {
                this.emitLine("part '", name, ".g.dart';");
            }
        }
    }

    protected emitDescriptionBlock(lines: Sourcelike[]): void {
        this.emitCommentLines(lines, { lineStart: "///", beforeComment: "" });
    }

    protected emitBlock(line: Sourcelike, f: () => void): void {
        this.emitLine(line, " {");
        this.indent(f);
        this.emitLine("}");
    }

    protected dartType(
        t: Type,
        withIssues = false,
        forceNullable = false,
    ): Sourcelike {
        const nullable =
            forceNullable ||
            (t.isNullable && !this._options.requiredProperties);
        const withNullable = (s: Sourcelike): Sourcelike =>
            nullable ? [s, "?"] : s;
        return matchType<Sourcelike>(
            t,
            (_anyType) =>
                maybeAnnotated(withIssues, anyTypeIssueAnnotation, "dynamic"),
            (_nullType) =>
                maybeAnnotated(withIssues, nullTypeIssueAnnotation, "dynamic"),
            (_boolType) => withNullable("bool"),
            (_integerType) => withNullable("int"),
            (_doubleType) => withNullable("double"),
            (_stringType) => withNullable("String"),
            (arrayType) =>
                withNullable([
                    "List<",
                    this.dartType(arrayType.items, withIssues),
                    ">",
                ]),
            (classType) => withNullable(this.nameForNamedType(classType)),
            (mapType) =>
                withNullable([
                    "Map<String, ",
                    this.dartType(mapType.values, withIssues),
                    ">",
                ]),
            (enumType) => withNullable(this.nameForNamedType(enumType)),
            (unionType) => {
                const maybeNullable = nullableFromUnion(unionType);
                if (maybeNullable === null) {
                    return discriminatedUnionForType(unionType) === undefined
                        ? "dynamic"
                        : withNullable(this.nameForNamedType(unionType));
                }

                return withNullable(this.dartType(maybeNullable, withIssues));
            },
            (transformedStringType) => {
                switch (transformedStringType.kind) {
                    case "date-time":
                    case "date":
                        return withNullable("DateTime");
                    default:
                        return withNullable("String");
                }
            },
        );
    }

    // biome-ignore format: keep the constraint wrapper compact
    protected mapList(
        isNullable: boolean,
        itemType: Sourcelike,
        list: Sourcelike,
        mapper: Sourcelike,
        constrained?: Type,
    ): Sourcelike {
        const [min, max] = constrained === undefined ? [undefined, undefined] : (minMaxItemsForType(constrained) ?? []);
        const checked = (value: Sourcelike): Sourcelike =>
            min === undefined && max === undefined ? value : [
                "(() { final list = ", value, "; if (",
                [min !== undefined && `list.length < ${min}`, max !== undefined && `list.length > ${max}`].filter(Boolean).join(" || "),
                ") throw FormatException('Invalid array length'); return list; })()",
            ];
        if (isNullable && !this._options.requiredProperties) {
            return [
                list,
                " == null ? null : ",
                checked(["List<", itemType, ">.from(", list, "!.map((x) => ", mapper, "))"]),
            ];
        }

        return checked(["List<", itemType, ">.from(", list, ".map((x) => ", mapper, "))"]);
    }

    protected mapMap(
        isNullable: boolean,
        valueType: Sourcelike,
        map: Sourcelike,
        valueMapper: Sourcelike,
    ): Sourcelike {
        if (isNullable && !this._options.requiredProperties) {
            return [
                map,
                " == null ? null : ",
                "Map.from(",
                map,
                "!).map((k, v) => MapEntry<String, ",
                valueType,
                ">(k, ",
                valueMapper,
                "))",
            ];
        }

        return [
            "Map.from(",
            map,
            ").map((k, v) => MapEntry<String, ",
            valueType,
            ">(k, ",
            valueMapper,
            "))",
        ];
    }

    protected mapClass(
        isNullable: boolean,
        classType: ClassType | UnionType,
        dynamic: Sourcelike,
    ): Sourcelike {
        if (isNullable && !this._options.requiredProperties) {
            return [
                dynamic,
                " == null ? null : ",
                this.nameForNamedType(classType),
                ".",
                this.fromJson,
                "(",
                dynamic,
                ")",
            ];
        }

        return [
            this.nameForNamedType(classType),
            ".",
            this.fromJson,
            "(",
            dynamic,
            ")",
        ];
    }

    // FIXME: refactor this
    // If the first time is the unionType type, after nullableFromUnion conversion,
    // the isNullable property will become false, which is obviously wrong,
    // so add isNullable property
    protected fromDynamicExpression(
        // biome-ignore lint/style/useDefaultParameterLast: part of the exported DartRenderer API; removing the default would break downstream subclasses
        isNullable = false,
        t: Type,
        ...dynamic: Sourcelike[]
    ): Sourcelike {
        const validateString = (type: Type, value: Sourcelike): Sourcelike => {
            const [min, max] = minMaxLengthForType(type) ?? [];
            if (min === undefined && max === undefined) return value;
            return [
                isNullable ? [value, " == null ? null : "] : [],
                "((x) => ",
                min === undefined ? "true" : `x.runes.length >= ${min}`,
                " && ",
                max === undefined ? "true" : `x.runes.length <= ${max}`,
                ' ? x : throw FormatException("Expected bounded string"))(',
                value,
                ")",
            ];
        };
        const validatePattern = (type: Type, value: Sourcelike): Sourcelike => {
            const pattern = patternForType(type);
            if (pattern === undefined) return value;
            const checked: Sourcelike = [
                '((x) => RegExp("',
                stringEscape(pattern),
                '").hasMatch(x) ? x : throw FormatException("Expected matching string"))(',
                value,
                ")",
            ];
            return isNullable
                ? [value, " == null ? null : ", checked]
                : checked;
        };
        const validateNumber = (type: Type, value: Sourcelike): Sourcelike => {
            const [min, max] = minMaxValueForType(type) ?? [];
            if (min === undefined && max === undefined) return value;
            return [
                isNullable ? [value, " == null ? null : "] : [],
                "((x) => ",
                min === undefined ? "true" : `x >= ${min}`,
                " && ",
                max === undefined ? "true" : `x <= ${max}`,
                ' ? x : throw FormatException("Expected bounded number"))(',
                value,
                ")",
            ];
        };
        return matchType<Sourcelike>(
            t,
            (_anyType) => dynamic,
            (_nullType) => dynamic, // FIXME: check null
            (_boolType) => dynamic,
            (integerType) => validateNumber(integerType, dynamic),
            (doubleType) =>
                validateNumber(doubleType, [dynamic, "?.toDouble()"]),
            (stringType) =>
                validatePattern(
                    stringType,
                    validateString(stringType, dynamic),
                ),
            (arrayType) =>
                this.mapList(
                    isNullable || arrayType.isNullable,
                    this.dartType(arrayType.items),
                    dynamic,
                    this.fromDynamicExpression(
                        arrayType.items.isNullable,
                        arrayType.items,
                        "x",
                    ),
                    arrayType,
                ),
            (classType) =>
                this.mapClass(
                    isNullable || classType.isNullable,
                    classType,
                    dynamic,
                ),
            (mapType) =>
                this.mapMap(
                    mapType.isNullable || isNullable,
                    this.dartType(mapType.values),
                    dynamic,
                    this.fromDynamicExpression(
                        mapType.values.isNullable,
                        mapType.values,
                        "v",
                    ),
                ),
            (enumType) => {
                const value: Sourcelike = [
                    defined(this._enumValues.get(enumType)),
                    ".map[",
                    dynamic,
                    "]!",
                ];
                return isNullable && !this._options.requiredProperties
                    ? [dynamic, " == null ? null : ", value]
                    : value;
            },
            (unionType) => {
                const maybeNullable = nullableFromUnion(unionType);
                if (maybeNullable === null) {
                    return discriminatedUnionForType(unionType) === undefined
                        ? dynamic
                        : this.mapClass(isNullable, unionType, dynamic);
                }

                return this.fromDynamicExpression(
                    unionType.isNullable,
                    maybeNullable,
                    dynamic,
                );
            },
            (transformedStringType) => {
                switch (transformedStringType.kind) {
                    case "uuid":
                        return [
                            isNullable ? [dynamic, " == null ? null : "] : [],
                            "((String x) => RegExp(r'^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$').hasMatch(x)",
                            " ? x : throw FormatException('Invalid UUID'))(",
                            dynamic,
                            ")",
                        ];
                    case "date-time":
                    case "date":
                        if (
                            (transformedStringType.isNullable || isNullable) &&
                            !this._options.requiredProperties
                        ) {
                            return [
                                dynamic,
                                " == null ? null : ",
                                "DateTime.parse(",
                                dynamic,
                                ")",
                            ];
                        }

                        return ["DateTime.parse(", dynamic, ")"];
                    default:
                        return dynamic;
                }
            },
        );
    }

    // FIXME: refactor this
    // If the first time is the unionType type, after nullableFromUnion conversion,
    // the isNullable property will become false, which is obviously wrong,
    // so add isNullable property
    protected toDynamicExpression(
        // biome-ignore lint/style/useDefaultParameterLast: part of the exported DartRenderer API; removing the default would break downstream subclasses
        isNullable = false,
        t: Type,
        ...dynamic: Sourcelike[]
    ): Sourcelike {
        const callToJson = (named: Type): Sourcelike =>
            (named.isNullable || isNullable) &&
            !this._options.requiredProperties
                ? [dynamic, "?.", this.toJson, "()"]
                : [dynamic, ".", this.toJson, "()"];
        return matchType<Sourcelike>(
            t,
            (_anyType) => dynamic,
            (_nullType) => dynamic,
            (_boolType) => dynamic,
            (_integerType) => dynamic,
            (_doubleType) => dynamic,
            (_stringType) => dynamic,
            (arrayType) =>
                this.mapList(
                    arrayType.isNullable || isNullable,
                    "dynamic",
                    dynamic,
                    this.toDynamicExpression(
                        arrayType.items.isNullable,
                        arrayType.items,
                        "x",
                    ),
                ),
            callToJson,
            (mapType) =>
                this.mapMap(
                    mapType.isNullable || isNullable,
                    "dynamic",
                    dynamic,
                    this.toDynamicExpression(
                        mapType.values.isNullable,
                        mapType.values,
                        "v",
                    ),
                ),
            (enumType) => {
                return [
                    defined(this._enumValues.get(enumType)),
                    ".reverse[",
                    dynamic,
                    "]",
                ];
            },
            (unionType) => {
                const maybeNullable = nullableFromUnion(unionType);
                if (maybeNullable === null) {
                    return discriminatedUnionForType(unionType) === undefined
                        ? dynamic
                        : callToJson(unionType);
                }

                return this.toDynamicExpression(
                    unionType.isNullable,
                    maybeNullable,
                    dynamic,
                );
            },
            (transformedStringType) => {
                switch (transformedStringType.kind) {
                    case "date-time":
                        if (
                            !this._options.requiredProperties &&
                            (transformedStringType.isNullable || isNullable)
                        ) {
                            return [dynamic, "?.toIso8601String()"];
                        }

                        return [dynamic, ".toIso8601String()"];
                    case "date":
                        if (
                            !this._options.requiredProperties &&
                            (transformedStringType.isNullable || isNullable)
                        ) {
                            return [
                                dynamic,
                                ' == null ? null : "${',
                                dynamic,
                                "!.year.toString().padLeft(4, '0')",
                                "}-${",
                                dynamic,
                                "!.month.toString().padLeft(2, '0')}-${",
                                dynamic,
                                "!.day.toString().padLeft(2, '0')}\"",
                            ];
                        }

                        return [
                            '"${',
                            dynamic,
                            ".year.toString().padLeft(4, '0')",
                            "}-${",
                            dynamic,
                            ".month.toString().padLeft(2, '0')}-${",
                            dynamic,
                            ".day.toString().padLeft(2, '0')}\"",
                        ];
                    default:
                        return dynamic;
                }
            },
        );
    }

    private _emitEmptyConstructor(className: Name): void {
        this.emitLine(className, "();");
    }

    private _emitConstructor(c: ClassType, className: Name): void {
        this.emitLine(className, "({");
        this.indent(() => {
            this.forEachClassProperty(c, "none", (name, _, prop) => {
                const required =
                    this._options.requiredProperties ||
                    !prop.type.isNullable ||
                    !prop.isOptional;
                this.emitLine(required ? "required " : "", "this.", name, ",");
            });
        });
        this.emitLine("});");
        this.ensureBlankLine();
    }

    private _emitVariables(c: ClassType): void {
        this.forEachClassProperty(c, "none", (name, jsonName, p) => {
            const description = this.descriptionForClassProperty(c, jsonName);
            if (description !== undefined) {
                this.emitDescription(description);
            }

            if (this._options.useHive) {
                this.classPropertyCounter++;
                this.emitLine(`@HiveField(${this.classPropertyCounter})`);
            }

            if (this._options.useJsonAnnotation) {
                this.classPropertyCounter++;
                this.emitLine(`@JsonKey(name: "${stringEscape(jsonName)}")`);
            }

            this.emitLine(
                this._options.finalProperties ? "final " : "",
                this.dartType(p.type, true),
                " ",
                name,
                ";",
            );
        });
    }

    private _emitCopyConstructor(c: ClassType, className: Name): void {
        this.ensureBlankLine();
        if (c.getProperties().size === 0) {
            this.emitLine(className, " copyWith() => ", className, "();");
            return;
        }

        this.emitLine(className, " copyWith({");
        this.indent(() => {
            this.forEachClassProperty(c, "none", (name, _, _p) => {
                this.emitLine(
                    this.dartType(_p.type, true, true),
                    " ",
                    name,
                    ",",
                );
            });
        });
        this.emitLine("}) => ");
        this.indent(() => {
            this.emitLine(className, "(");
            this.indent(() => {
                this.forEachClassProperty(c, "none", (name, _, _p) => {
                    this.emitLine(name, ": ", name, " ?? ", "this.", name, ",");
                });
            });
            this.emitLine(");");
        });
    }

    private _emitStringJsonEncoderDecoder(className: Name): void {
        this.ensureBlankLine();
        this.emitLine(
            "factory ",
            className,
            ".from",
            this._options.methodNamesWithMap ? "Json" : "RawJson",
            "(String str) => ",
            className,
            ".",
            this.fromJson,
            "(json.decode(str));",
        );

        this.ensureBlankLine();
        this.emitLine(
            "String ",
            this._options.methodNamesWithMap
                ? "toJson() => "
                : "toRawJson() => ",
            "json.encode(",
            this.toJson,
            "());",
        );
    }

    private _emitMapEncoderDecoder(c: ClassType, className: Name): void {
        this.ensureBlankLine();
        this.emitLine(
            "factory ",
            className,
            ".",
            this.fromJson,
            "(Map<String, dynamic> json) => ",
            className,
            "(",
        );
        this.indent(() => {
            this.forEachClassProperty(c, "none", (name, jsonName, property) => {
                const key = stringEscape(jsonName);
                const value = `json["${key}"]`;
                const input =
                    !property.isOptional && property.type.isNullable
                        ? `(json.containsKey("${key}") ? ${value} : throw FormatException('Missing required property'))`
                        : value;
                this.emitLine(
                    name,
                    ": ",
                    this.fromDynamicExpression(
                        property.type.isNullable,
                        property.type,
                        input,
                    ),
                    ",",
                );
            });
        });
        this.emitLine(");");

        this.ensureBlankLine();

        this.emitLine("Map<String, dynamic> ", this.toJson, "() => {");
        this.indent(() => {
            this.forEachClassProperty(c, "none", (name, jsonName, property) => {
                this.emitLine(
                    '"',
                    stringEscape(jsonName),
                    '": ',
                    this.toDynamicExpression(
                        property.type.isNullable,
                        property.type,
                        name,
                    ),
                    ",",
                );
            });
        });
        this.emitLine("};");
    }

    /** The discriminated unions that the class is a member of. */
    private implementsClause(c: ClassType): Sourcelike {
        const unions = Array.from(this.namedUnions).filter((u) =>
            discriminatedUnionForType(u)?.values.has(c),
        );
        return unions.map((u, i) => [
            i === 0 ? " implements " : ", ",
            this.nameForNamedType(u),
        ]);
    }

    protected emitDiscriminatedUnionDefinition(
        u: UnionType,
        unionName: Name,
    ): void {
        const discriminated = discriminatedUnionForType(u);
        if (discriminated === undefined) return;

        this.ensureBlankLine();
        this.emitDescription(this.descriptionForType(u));
        this.emitBlock(["sealed class ", unionName], () => {
            if (this._options.justTypes) return;

            const { fromJson, toJson } = this;
            if (this._options.codersInClass && !this.usesJsonPackage) {
                this._emitStringJsonEncoderDecoder(unionName);
                this.ensureBlankLine();
            }

            const property = stringEscape(discriminated.property);
            this.emitLine(
                "factory ",
                unionName,
                ".",
                fromJson,
                '(Map<String, dynamic> json) => switch (json["',
                property,
                '"]) {',
            );
            this.indent(() => {
                discriminated.values.forEach((value, o) => {
                    this.emitLine(
                        '"',
                        stringEscape(value),
                        '" => ',
                        this.nameForNamedType(o),
                        ".",
                        fromJson,
                        "(json),",
                    );
                });
                this.emitLine(
                    '_ => throw FormatException("Cannot decode ',
                    unionName,
                    '"),',
                );
            });
            this.emitLine("};");
            this.ensureBlankLine();
            this.emitLine("Map<String, dynamic> ", toJson, "();");
        });
    }

    protected emitClassDefinition(c: ClassType, className: Name): void {
        this.emitDescription(this.descriptionForType(c));
        if (this._options.useHive) {
            this.classCounter++;
            this.emitLine(`@HiveType(typeId: ${this.classCounter})`);
            this.classPropertyCounter = 0;
        }

        if (this._options.useJsonAnnotation) {
            this.emitLine("@JsonSerializable()");
        }

        this.emitBlock(["class ", className, this.implementsClause(c)], () => {
            if (c.getProperties().size === 0) {
                this._emitEmptyConstructor(className);
            } else {
                this._emitVariables(c);
                this.ensureBlankLine();
                this._emitConstructor(c, className);
            }

            if (this._options.generateCopyWith) {
                this._emitCopyConstructor(c, className);
            }

            if (this._options.useJsonAnnotation) {
                this.ensureBlankLine();
                this.emitLine(
                    // factory PublicAnswer.fromJson(Map<String, dynamic> json) => _$PublicAnswerFromJson(json);
                    "factory ",
                    className,
                    ".fromJson(Map<String, dynamic> json) => ",
                    "_$",
                    className,
                    "FromJson(json);",
                );

                this.ensureBlankLine();
                this.emitLine(
                    // Map<String, dynamic> toJson() => _$PublicAnswerToJson(this);
                    "Map<String, dynamic> toJson() => ",
                    "_$",
                    className,
                    "ToJson(this);",
                );
            } else {
                if (this._options.justTypes) return;

                if (this._options.codersInClass) {
                    this._emitStringJsonEncoderDecoder(className);
                }

                this._emitMapEncoderDecoder(c, className);
            }
        });
    }

    protected emitFreezedClassDefinition(c: ClassType, className: Name): void {
        this.emitDescription(this.descriptionForType(c));

        this.emitLine("@freezed");
        this.emitBlock(
            [
                "abstract class ",
                className,
                " with _$",
                className,
                this.implementsClause(c),
            ],
            () => {
                if (c.getProperties().size === 0) {
                    this.emitLine(
                        "const factory ",
                        className,
                        "() = _",
                        className,
                        ";",
                    );
                } else {
                    this.emitLine("const factory ", className, "({");
                    this.indent(() => {
                        this.forEachClassProperty(
                            c,
                            "none",
                            (name, jsonName, prop) => {
                                const description =
                                    this.descriptionForClassProperty(
                                        c,
                                        jsonName,
                                    );
                                if (description !== undefined) {
                                    this.emitDescription(description);
                                }

                                const required =
                                    this._options.requiredProperties ||
                                    !prop.type.isNullable ||
                                    !prop.isOptional;
                                this.classPropertyCounter++;
                                this.emitLine(
                                    `@JsonKey(name: "${stringEscape(jsonName)}")`,
                                );

                                this.emitLine(
                                    required ? "required " : "",
                                    this.dartType(prop.type, true),
                                    " ",
                                    name,
                                    ",",
                                );
                            },
                        );
                    });
                    this.emitLine("}) = _", className, ";");
                }

                if (this._options.justTypes) return;

                this.ensureBlankLine();
                this.emitLine(
                    // factory PublicAnswer.fromJson(Map<String, dynamic> json) => _$PublicAnswerFromJson(json);
                    "factory ",
                    className,
                    ".fromJson(Map<String, dynamic> json) => ",
                    "_$",
                    className,
                    "FromJson(json);",
                );
            },
        );
    }

    protected emitEnumDefinition(e: EnumType, enumName: Name): void {
        this.emitDescription(this.descriptionForType(e));
        this.emitLine("enum ", enumName, " {");
        this.indent(() => {
            this.forEachEnumCase(e, "none", (name, jsonName, pos) => {
                const comma = pos === "first" || pos === "middle" ? "," : [];
                if (this._options.useJsonAnnotation) {
                    this.emitLine('@JsonValue("', stringEscape(jsonName), '")');
                }

                this.emitLine(name, comma);
            });
        });
        this.emitLine("}");

        if (this._options.justTypes) return;

        this.ensureBlankLine();
        this.emitLine(
            "final ",
            defined(this._enumValues.get(e)),
            " = EnumValues({",
        );
        this.indent(() => {
            this.forEachEnumCase(e, "none", (name, jsonName, pos) => {
                const comma = pos === "first" || pos === "middle" ? "," : [];
                this.emitLine(
                    '"',
                    stringEscape(jsonName),
                    '": ',
                    enumName,
                    ".",
                    name,
                    comma,
                );
            });
        });
        this.emitLine("});");

        this._needEnumValues = true;
    }

    protected emitEnumValues(): void {
        this.ensureBlankLine();
        this.emitMultiline(`class EnumValues<T> {
	Map<String, T> map;
	late Map<T, String> reverseMap;

	EnumValues(this.map);

	Map<T, String> get reverse {
			reverseMap = map.map((k, v) => MapEntry(v, k));
			return reverseMap;
	}
}`);
    }

    private _emitTopLvlEncoderDecoder(): void {
        this.forEachTopLevel("leading-and-interposing", (t, name) => {
            const { encoder, decoder } = defined(
                this._topLevelDependents.get(name),
            );

            this.emitLine(
                this.dartType(t),
                " ",
                decoder,
                "(String str) => ",
                this.fromDynamicExpression(t.isNullable, t, "json.decode(str)"),
                ";",
            );

            this.ensureBlankLine();

            this.emitLine(
                "String ",
                encoder,
                "(",
                this.dartType(t),
                " data) => json.encode(",
                this.toDynamicExpression(t.isNullable, t, "data"),
                ");",
            );

            // this.emitBlock(["String ", encoder, "(", this.dartType(t), " data)"], () => {
            //     this.emitJsonEncoderBlock(t);
            // });
        });
    }

    protected emitSourceStructure(): void {
        this.emitFileHeader();

        if (!this._options.justTypes && !this._options.codersInClass) {
            this._emitTopLvlEncoderDecoder();
        }

        this.forEachNamedType(
            "leading-and-interposing",
            (c: ClassType, n: Name) =>
                this._options.useFreezed
                    ? this.emitFreezedClassDefinition(c, n)
                    : this.emitClassDefinition(c, n),
            (e, n) => this.emitEnumDefinition(e, n),
            // We don't support other unions yet.
            (u, n) => this.emitDiscriminatedUnionDefinition(u, n),
        );

        if (this._needEnumValues) {
            this.emitEnumValues();
        }
    }
}
