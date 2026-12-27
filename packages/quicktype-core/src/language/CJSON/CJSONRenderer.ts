import { modifySource } from "../../Source.js";
import { arrayIntercalate } from "collection-utils";

// FIXME: NEEDS REFACTOR
/* eslint-disable @typescript-eslint/no-shadow */
/* eslint-disable @typescript-eslint/naming-convention */

import { getAccessorName } from "../../attributes/AccessorNames.js";
import {
    minMaxItemsForType,
    minMaxLengthForType,
    minMaxValueForType,
    patternForType,
} from "../../attributes/Constraints.js";
import { enumCaseValues } from "../../attributes/EnumValues.js";
import {
    ConvenienceRenderer,
    type ForbiddenWordsInfo,
} from "../../ConvenienceRenderer.js";
import {
    type Name,
    type NameStyle,
    type Namer,
    funPrefixNamer,
} from "../../Naming.js";
import type { RenderContext } from "../../Renderer.js";
import type { OptionValues } from "../../RendererOptions/index.js";
import type { Sourcelike } from "../../Source.js";
import {
    snakeCase,
    type NamingStyle,
    allUpperWordStyle,
    makeNameStyle,
    stringEscape,
} from "../../support/Strings.js";
import {
    assert,
    assertNever,
    defined,
    numberEnumValues,
    panic,
} from "../../support/Support.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import {
    ArrayType,
    ClassType,
    type DiscriminatedUnion,
    EnumType,
    MapType,
    type Type,
    UnionType,
    discriminatedUnionForType,
} from "../../Type/index.js";
import {
    matchType,
    nullableFromUnion,
    removeNullFromUnion,
} from "../../Type/TypeUtils.js";

import { keywords } from "./constants.js";
import type { cJSONOptions } from "./language.js";
import {
    GlobalNames,
    IncludeKind,
    type IncludeMap,
    type IncludeRecord,
    type TypeCJSON,
    type TypeRecord,
    legalizeName,
} from "./utils.js";

function cStringEscape(s: string): string {
    return stringEscape(s).replace(
        /\\u00(0[0-9a-f]|1[0-9a-f]|7f|8[0-9a-f]|9[0-9a-f])/g,
        (_match, hex: string) => {
            const cp = Number.parseInt(hex, 16);
            const octal = (b: number) => `\\${b.toString(8).padStart(3, "0")}`;
            return cp < 0x80 ? octal(cp) : octal(0xc2) + octal(cp);
        },
    );
}

export class CJSONRenderer extends ConvenienceRenderer {
    private currentHeaderFilename:
        | string
        | undefined; /* Current header filename */

    private currentSourceFilename:
        | string
        | undefined; /* Current source filename */

    private readonly memberNameStyle: NameStyle; /* Member name style */

    private readonly namedTypeNameStyle: NameStyle; /* Named type name style */

    private readonly forbiddenGlobalNames: string[]; /* Forbidden global names */

    protected readonly typeIntegerSize: string; /* Integer code generation type */

    protected readonly hashtableSize: string; /* Hashtable default size */

    protected readonly typeNamingStyle: NamingStyle; /* Type naming style */

    protected readonly enumeratorNamingStyle: NamingStyle; /* Enum naming style */

    private readonly includes: string[];

    /**
     * Constructor
     * @param targetLanguage: target language
     * @param renderContext: render context
     * @param _options: renderer options
     */
    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<typeof cJSONOptions>,
    ) {
        super(targetLanguage, renderContext);
        this.typeIntegerSize = _options.typeIntegerSize;
        this.hashtableSize = _options.hashtableSize;
        this.typeNamingStyle = _options.typeNamingStyle;
        this.namedTypeNameStyle = makeNameStyle(
            this.typeNamingStyle,
            legalizeName,
        );
        this.enumeratorNamingStyle = _options.enumeratorNamingStyle;
        this.memberNameStyle = makeNameStyle(
            _options.memberNamingStyle,
            legalizeName,
        );
        this.forbiddenGlobalNames = [];
        this.includes = [];
        for (const type of numberEnumValues(GlobalNames)) {
            const genName = this.namedTypeNameStyle(GlobalNames[type]);
            this.forbiddenGlobalNames.push(genName);
        }
    }

    /**
     * Build forbidden names for namespace
     * @return Forbidden names for namespace
     */
    protected forbiddenNamesForGlobalNamespace(): string[] {
        return [...keywords, ...this.forbiddenGlobalNames];
    }

    /**
     * Build forbidden names for enums
     * @return Forbidden names for enums
     */
    protected forbiddenForEnumCases(
        _enumType: EnumType,
        _enumName: Name,
    ): ForbiddenWordsInfo {
        return { names: [], includeGlobalForbidden: true };
    }

    /**
     * Build forbidden names for unions members
     * @return Forbidden names for unions members
     */
    protected forbiddenForUnionMembers(
        _u: UnionType,
        _unionName: Name,
    ): ForbiddenWordsInfo {
        return { names: [], includeGlobalForbidden: true };
    }

    /**
     * Build forbidden names for objects
     * @return Forbidden names for objects
     */
    protected forbiddenForObjectProperties(
        _c: ClassType,
        _className: Name,
    ): ForbiddenWordsInfo {
        return { names: [], includeGlobalForbidden: true };
    }

    /**
     * Build types member names
     * @return types member namer
     */
    protected makeNamedTypeNamer(): Namer {
        return funPrefixNamer("types", this.namedTypeNameStyle);
    }

    /**
     * Build object properties member names
     * @return object properties member namer
     */
    protected namerForObjectProperty(): Namer {
        return funPrefixNamer("members", this.memberNameStyle);
    }

    /**
     * Build union member names
     * @return union member namer
     */
    protected makeUnionMemberNamer(): Namer {
        return funPrefixNamer("members", this.memberNameStyle);
    }

    /**
     * Build enum member names
     * @return enum member namer
     */
    protected makeEnumCaseNamer(): Namer {
        return funPrefixNamer(
            "enumerators",
            makeNameStyle(this.enumeratorNamingStyle, legalizeName),
        );
    }

    /**
     * Override of super proposeUnionMemberName function
     * @param unionType: union type
     * @param unionName: union name
     * @param fieldType: field type
     * @param lookup: Lookup function
     * @return Proposed union member name
     */
    protected proposeUnionMemberName(
        unionType: UnionType,
        unionName: Name,
        fieldType: Type,
        lookup: (n: Name) => string,
    ): string {
        let fieldName = super.proposeUnionMemberName(
            unionType,
            unionName,
            fieldType,
            lookup,
        );
        if (fieldName === "bool") {
            fieldName = "boolean";
        } else if (fieldName === "double") {
            fieldName = "number";
        }

        return fieldName;
    }

    /**
     * Function called to emit typedef alias for a a given type
     * @param fieldType: the variable type
     * @param fieldName: name of the variable
     */
    protected emitTypedefAlias(fieldType: Type, fieldName: Name): void {
        if (this._options.addTypedefAlias) {
            this.emitLine(
                "typedef ",
                this.quicktypeTypeToCJSON(fieldType, false).cType,
                " ",
                fieldName,
                ";",
            );
            this.ensureBlankLine();
        }
    }

    /**
     * Function called to create header and source file(s)
     * @param proposedFilename: source filename provided from stdin (without extensions)
     */
    protected emitSourceStructure(proposedFilename: string): void {
        /* Depending of source style option, generate a unique header or multiple header files */
        if (this._options.typeSourceStyle) {
            this.emitSingleSourceStructure(proposedFilename);
        } else {
            this.emitMultiSourceStructure();
        }
    }

    /**
     * Function called to create a single pair of header/source files with types and generators
     * @param proposedFilename: source filename provided from stdin
     */
    protected emitSingleSourceStructure(proposedFilename: string): void {
        /* Create header file */
        this.startHeaderFile(proposedFilename);

        /* Create types */
        this.forEachDeclaration("leading-and-interposing", (decl) => {
            if (decl.kind === "forward") {
                this.emitLine("struct ", this.nameForNamedType(decl.type), ";");
            } else if (decl.kind === "define") {
                const type = decl.type;
                if (type instanceof ClassType) {
                    this.emitClassTypedef(type);
                } else if (type instanceof EnumType) {
                    this.emitEnumTypedef(type);
                } else if (type instanceof UnionType) {
                    this.emitUnionTypedef(type);
                } else {
                    panic("Cannot declare type");
                }
            } else {
                assertNever(decl.kind);
            }
        });

        /* Create top level type */
        this.forEachTopLevel(
            "leading",
            (type: Type, className: Name) =>
                this.emitTopLevelTypedef(type, className),
            (type) => this.namedTypeToNameForTopLevel(type) === undefined,
        );

        /* Create enum prototypes */
        this.forEachEnum(
            "leading-and-interposing",
            (enumType: EnumType, _enumName: Name) =>
                this.emitEnumPrototypes(enumType),
        );

        /* Create union prototypes */
        this.forEachUnion("leading-and-interposing", (unionType: UnionType) =>
            this.emitUnionPrototypes(unionType),
        );

        /* Create class prototypes */
        this.forEachObject(
            "leading-and-interposing",
            (classType: ClassType, _className: Name) =>
                this.emitClassPrototypes(classType),
        );

        /* Create top level prototypes */
        this.forEachTopLevel(
            "leading",
            (type: Type, className: Name) =>
                this.emitTopLevelPrototypes(type, className),
            (type) => this.namedTypeToNameForTopLevel(type) === undefined,
        );

        if (!this._options.headerOnly) {
            /* Close header file */
            this.finishHeaderFile();

            /* Create source file */
            this.startSourceFile(proposedFilename);
        }

        /* Create enum functions */
        this.forEachEnum(
            "leading-and-interposing",
            (enumType: EnumType, _enumName: Name) =>
                this.emitEnumFunctions(enumType),
        );

        /* Create union functions */
        this.forEachUnion("leading-and-interposing", (unionType: UnionType) =>
            this.emitUnionFunctions(unionType),
        );

        /* Create class functions */
        this.forEachObject(
            "leading-and-interposing",
            (classType: ClassType, _className: Name) =>
                this.emitClassFunctions(classType),
        );

        /* Create top level functions */
        this.forEachTopLevel(
            "leading",
            (type: Type, className: Name) =>
                this.emitTopLevelFunctions(type, className),
            (type) => this.namedTypeToNameForTopLevel(type) === undefined,
        );

        this.finishCurrentFile();
    }

    /**
     * Function called to create a multiple header files with types and generators
     */
    protected emitMultiSourceStructure(): void {
        /* Create each file */
        this.forEachNamedType(
            "leading-and-interposing",
            (classType: ClassType, _name: Name) => {
                this.emitClass(classType);
            },
            (enumType, _name) => {
                this.emitEnum(enumType);
            },
            (unionType, _name) => {
                this.emitUnion(unionType);
            },
        );

        /* Create top level file */
        this.forEachTopLevel(
            "leading",
            (type: Type, className: Name) =>
                this.emitTopLevel(type, className, this.includes),
            (type) => this.namedTypeToNameForTopLevel(type) === undefined,
        );
    }

    /**
     * Function called to create an enum header files with types and generators
     * @param enumType: enum type
     */
    protected emitEnum(enumType: EnumType): void {
        /* Create file */
        const enumName = this.nameForNamedType(enumType);
        const headerFilename = this.sourcelikeToString(enumName).concat(".h");
        this.includes.push(headerFilename);
        this.startHeaderFile(headerFilename);

        /* Create includes */
        this.emitIncludes(enumType, this.sourcelikeToString(headerFilename));

        /* Create types */
        this.emitEnumTypedef(enumType);

        /* Create prototypes */
        this.emitEnumPrototypes(enumType);

        if (!this._options.headerOnly) {
            /* Close header file */
            this.finishHeaderFile();

            /* Create source file */
            this.startSourceFile(headerFilename);
        }

        /* Create functions */
        this.emitEnumFunctions(enumType);

        this.finishCurrentFile();
    }

    /**
     * Function called to create enum typedef
     * @param enumType: enum type
     */
    protected emitEnumTypedef(enumType: EnumType): void {
        /* FIXME: Now there is a language with need of global enum name, see FIXME in makeNameForEnumCase of ConvenienceRenderer.ts, should simplify here when fixed */

        const enumName = this.nameForNamedType(enumType);
        const enumValues = enumCaseValues(enumType, this.targetLanguage.name);

        this.emitDescription(this.descriptionForType(enumType));
        this.emitBlock(
            ["enum ", enumName],
            () => {
                const combinedName = allUpperWordStyle(
                    this.sourcelikeToString(enumName),
                );
                let isFirst = true;
                this.forEachEnumCase(enumType, "none", (name, jsonName) => {
                    if (enumValues !== undefined) {
                        const [enumValue] = getAccessorName(
                            enumValues,
                            jsonName,
                        );
                        if (enumValue !== undefined) {
                            this.emitLine(
                                combinedName,
                                "_",
                                name,
                                " = ",
                                enumValue.toString(),
                                ",",
                            );
                        } else {
                            this.emitLine(
                                combinedName,
                                "_",
                                name,
                                isFirst ? " = 1," : ",",
                            );
                        }
                    } else {
                        this.emitLine(
                            combinedName,
                            "_",
                            name,
                            isFirst ? " = 1," : ",",
                        );
                    }
                    isFirst = false;
                });
            },
            "",
            true,
        );
        this.ensureBlankLine();
        this.emitTypedefAlias(enumType, enumName);
    }

    /**
     * Function called to create enum prototypes
     * @param enumType: enum type
     */
    protected emitEnumPrototypes(enumType: EnumType): void {
        const enumName = this.nameForNamedType(enumType);

        this.emitLine(
            "enum ",
            enumName,
            " cJSON_Get",
            enumName,
            "Value(",
            this.withConst("cJSON"),
            " * j);",
        );
        this.emitLine(
            "cJSON * cJSON_Create",
            enumName,
            "(",
            this.withConst(["enum ", enumName]),
            " x);",
        );
        this.ensureBlankLine();
    }

    /**
     * Function called to create enum functions
     * @param enumType: enum type
     */
    protected emitEnumFunctions(enumType: EnumType): void {
        const enumName = this.nameForNamedType(enumType);

        /* Create cJSON to enumName generator function */
        this.emitBlock(
            [
                "enum ",
                enumName,
                " cJSON_Get",
                enumName,
                "Value(",
                this.withConst("cJSON"),
                " * j)",
            ],
            () => {
                this.emitLine("enum ", enumName, " x = 0;");
                this.emitBlock(["if (NULL != j)"], () => {
                    let onFirst = true;
                    const combinedName = allUpperWordStyle(
                        this.sourcelikeToString(enumName),
                    );
                    this.forEachEnumCase(enumType, "none", (name, jsonName) => {
                        jsonName = cStringEscape(jsonName);
                        this.emitLine(
                            onFirst ? "" : "else ",
                            'if (!strcmp(cJSON_GetStringValue(j), "',
                            jsonName,
                            '")) x = ',
                            combinedName,
                            "_",
                            name,
                            ";",
                        );
                        onFirst = false;
                    });
                });
                this.emitLine("return x;");
            },
        );
        this.ensureBlankLine();

        /* Create enumName to cJSON generator function */
        this.emitBlock(
            [
                "cJSON * cJSON_Create",
                enumName,
                "(",
                this.withConst(["enum ", enumName]),
                " x)",
            ],
            () => {
                this.emitLine("cJSON * j = NULL;");
                this.emitBlock(["switch (x)"], () => {
                    const combinedName = allUpperWordStyle(
                        this.sourcelikeToString(enumName),
                    );
                    this.forEachEnumCase(enumType, "none", (name, jsonName) => {
                        jsonName = cStringEscape(jsonName);
                        this.emitLine(
                            "case ",
                            combinedName,
                            "_",
                            name,
                            ': j = cJSON_CreateString("',
                            jsonName,
                            '"); break;',
                        );
                    });
                });
                this.emitLine("return j;");
            },
        );
        this.ensureBlankLine();
    }

    /**
     * Function called to create a union header files with types and generators
     * @param unionType: union type
     */
    protected emitUnion(unionType: UnionType): void {
        /* Create file */
        const unionName = this.nameForNamedType(unionType);
        const headerFilename = this.sourcelikeToString(unionName).concat(".h");
        this.includes.push(headerFilename);
        this.startHeaderFile(headerFilename);

        /* Create includes */
        this.emitIncludes(unionType, this.sourcelikeToString(headerFilename));

        /* Create types */
        this.emitUnionTypedef(unionType);

        /* Create prototypes */
        this.emitUnionPrototypes(unionType);

        if (!this._options.headerOnly) {
            /* Close header file */
            this.finishHeaderFile();

            /* Create source file */
            this.startSourceFile(headerFilename);
        }

        /* Create functions */
        this.emitUnionFunctions(unionType);

        this.finishCurrentFile();
    }

    /**
     * Function called to create union typedef
     * @param unionType: union type
     */
    protected emitUnionTypedef(unionType: UnionType): void {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const [_hasNull, nonNulls] = removeNullFromUnion(unionType);
        const unionName = this.nameForNamedType(unionType);

        const discriminated = discriminatedUnionForType(unionType);
        if (discriminated !== undefined) {
            /* All members are objects, so cJSON types can't tell them apart */
            this.emitBlock(
                ["enum"],
                () => {
                    let value = 1;
                    for (const type of discriminated.values.keys()) {
                        this.emitLine(
                            this.discriminatedUnionType(unionType, type),
                            ` = ${value++},`,
                        );
                    }
                },
                "",
                true,
            );
            this.ensureBlankLine();
        }

        this.emitDescription(this.descriptionForType(unionType));
        this.emitBlock(
            ["struct ", unionName],
            () => {
                this.emitLine("int type;");
                this.emitBlock(
                    ["union"],
                    () => {
                        for (const type of nonNulls) {
                            const cJSON = this.quicktypeTypeToCJSON(
                                type,
                                false,
                            );
                            this.emitLine(
                                cJSON.cType,
                                cJSON.optionalQualifier !== "" ? " " : "",
                                cJSON.optionalQualifier,
                                " ",
                                this.nameForUnionMember(unionType, type),
                                ";",
                            );
                        }
                    },
                    "value",
                    true,
                );
            },
            "",
            true,
        );
        this.ensureBlankLine();
        this.emitTypedefAlias(unionType, unionName);
    }

    /**
     * Function called to create union prototypes
     * @param unionType: union type
     */
    protected emitUnionPrototypes(unionType: UnionType): void {
        const unionName = this.nameForNamedType(unionType);
        const renderedUnionName = this.sourcelikeToString(unionName);
        const checks: Sourcelike[] =
            discriminatedUnionForType(unionType) === undefined
                ? Array.from(unionType.members, (type) => [
                      this.quicktypeTypeToCJSON(type, false).isType,
                      "(j)",
                  ])
                : ["cJSON_IsObject(j)"];

        this.emitLine(
            "#define cJSON_Is",
            unionName,
            "(j) (",
            arrayIntercalate(" || ", checks),
            ")",
        );

        this.emitLine(
            "struct ",
            unionName,
            " * cJSON_Get",
            unionName,
            "Value(const cJSON * j);",
        );
        this.emitLine(
            "cJSON * cJSON_Create",
            unionName,
            "(",
            this.withConst(["struct ", unionName]),
            " * x);",
        );
        this.emitLine(
            "void cJSON_Delete",
            unionName,
            "(struct ",
            unionName,
            " * x);",
        );
        this.emitLine(
            `struct ${renderedUnionName} * cJSON_Parse${renderedUnionName}(const char * s);`,
        );
        this.emitLine(
            `char * cJSON_Print${renderedUnionName}(const struct ${renderedUnionName} * x);`,
        );
        this.ensureBlankLine();
    }

    /**
     * Name of the constant that tells which member a discriminated union has
     * @param unionType: union type
     * @param member: member of the union
     */
    private discriminatedUnionType(
        unionType: UnionType,
        member: Type,
    ): Sourcelike {
        return [
            "cJSON_",
            this.nameForNamedType(unionType),
            "_",
            this.nameForUnionMember(unionType, member),
        ];
    }

    /**
     * Function called to create discriminated union functions
     * @param unionType: union type
     * @param discriminated: how to tell the members apart
     */
    private emitDiscriminatedUnionFunctions(
        unionType: UnionType,
        discriminated: DiscriminatedUnion,
    ): void {
        const unionName = this.nameForNamedType(unionType);
        const renderedUnionName = this.sourcelikeToString(unionName);
        const { property, values } = discriminated;

        /* Create cJSON to unionType generator function */
        this.emitBlock(
            [
                "struct ",
                unionName,
                " * cJSON_Get",
                unionName,
                "Value(const cJSON * j)",
            ],
            () => {
                this.emitLine(
                    "struct ",
                    unionName,
                    " * x = cJSON_malloc(sizeof(struct ",
                    unionName,
                    "));",
                );
                this.emitBlock(["if (NULL != x)"], () => {
                    this.emitLine(
                        "memset(x, 0, sizeof(struct ",
                        unionName,
                        "));",
                    );
                    this.emitLine(
                        'const char * type = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(j, "',
                        cStringEscape(property),
                        '"));',
                    );
                    let onFirst = true;
                    values.forEach((value, type) => {
                        const cJSON = this.quicktypeTypeToCJSON(type, false);
                        const member = [
                            "x->value.",
                            this.nameForUnionMember(unionType, type),
                        ];
                        this.emitBlock(
                            [
                                onFirst ? "if (" : "else if (",
                                'NULL != type && !strcmp(type, "',
                                cStringEscape(value),
                                '"))',
                            ],
                            () => {
                                this.emitLine(
                                    member,
                                    " = ",
                                    cJSON.getValue,
                                    "(j);",
                                );
                                this.emitLine(
                                    "if (NULL != ",
                                    member,
                                    ") x->type = ",
                                    this.discriminatedUnionType(
                                        unionType,
                                        type,
                                    ),
                                    ";",
                                );
                            },
                        );
                        onFirst = false;
                    });
                    this.emitLine(
                        "if (0 == x->type) { cJSON_free(x); return NULL; }",
                    );
                });
                this.emitLine("return x;");
            },
        );
        this.emitUnionStringFunctions(renderedUnionName);
        this.ensureBlankLine();

        /* Create unionType to cJSON generator function */
        this.emitBlock(
            [
                "cJSON * cJSON_Create",
                unionName,
                "(",
                this.withConst(["struct ", unionName]),
                " * x)",
            ],
            () => {
                this.emitLine("cJSON * j = NULL;");
                this.emitForDiscriminatedUnionMember(
                    unionType,
                    discriminated,
                    (type, member) =>
                        this.emitLine(
                            "j = ",
                            this.quicktypeTypeToCJSON(type, false).createObject,
                            "(",
                            member,
                            ");",
                        ),
                );
                this.emitLine("return j;");
            },
        );
        this.ensureBlankLine();

        /* Create unionType delete function */
        this.emitBlock(
            ["void cJSON_Delete", unionName, "(struct ", unionName, " * x)"],
            () => {
                this.emitForDiscriminatedUnionMember(
                    unionType,
                    discriminated,
                    (type, member) =>
                        this.emitLine(
                            this.quicktypeTypeToCJSON(type, false).deleteType,
                            "(",
                            member,
                            ");",
                        ),
                );
                this.emitLine("cJSON_free(x);");
            },
        );
        this.ensureBlankLine();
    }

    /**
     * Function called to emit code for the member a discriminated union has
     * @param unionType: union type
     * @param discriminated: how to tell the members apart
     * @param emit: function to emit the code for a member
     */
    private emitForDiscriminatedUnionMember(
        unionType: UnionType,
        discriminated: DiscriminatedUnion,
        emit: (type: Type, member: Sourcelike) => void,
    ): void {
        let onFirst = true;
        for (const type of discriminated.values.keys()) {
            this.emitBlock(
                [
                    onFirst ? "if (" : "else if (",
                    "NULL != x && ",
                    this.discriminatedUnionType(unionType, type),
                    " == x->type)",
                ],
                () =>
                    emit(type, [
                        "x->value.",
                        this.nameForUnionMember(unionType, type),
                    ]),
            );
            onFirst = false;
        }
    }

    /**
     * Function called to create union functions that parse and print strings
     * @param renderedUnionName: name of the union
     */
    private emitUnionStringFunctions(renderedUnionName: string): void {
        this.emitLine(
            `struct ${renderedUnionName} * cJSON_Parse${renderedUnionName}(const char * s) { cJSON * j = cJSON_Parse(s); struct ${renderedUnionName} * x = j ? cJSON_Get${renderedUnionName}Value(j) : NULL; cJSON_Delete(j); return x; }`,
        );
        this.emitLine(
            `char * cJSON_Print${renderedUnionName}(const struct ${renderedUnionName} * x) { cJSON * j = cJSON_Create${renderedUnionName}(x); char * s = j ? cJSON_Print(j) : NULL; cJSON_Delete(j); return s; }`,
        );
    }

    /**
     * Function called to create union functions
     * @param unionType: union type
     */
    protected emitUnionFunctions(unionType: UnionType): void {
        const discriminated = discriminatedUnionForType(unionType);
        if (discriminated !== undefined) {
            this.emitDiscriminatedUnionFunctions(unionType, discriminated);
            return;
        }

        const [hasNull, nonNulls] = removeNullFromUnion(unionType);
        const unionName = this.nameForNamedType(unionType);
        const renderedUnionName = this.sourcelikeToString(unionName);

        /* Create cJSON to unionType generator function */
        this.emitBlock(
            [
                "struct ",
                unionName,
                " * cJSON_Get",
                unionName,
                "Value(const cJSON * j)",
            ],
            () => {
                let onFirst = true;
                this.emitLine(
                    "struct ",
                    unionName,
                    " * x = cJSON_malloc(sizeof(struct ",
                    unionName,
                    "));",
                );
                this.emitBlock(["if (NULL != x)"], () => {
                    this.emitLine(
                        "memset(x, 0, sizeof(struct ",
                        unionName,
                        "));",
                    );
                    if (hasNull !== null) {
                        this.emitBlock(["if (cJSON_IsNull(j))"], () => {
                            this.emitLine("x->type = cJSON_NULL;");
                        });
                        onFirst = false;
                    }

                    for (const type of nonNulls) {
                        const cJSON = this.quicktypeTypeToCJSON(type, false);
                        this.emitBlock(
                            [
                                onFirst === true ? "if (" : "else if (",
                                cJSON.isType,
                                "(j))",
                            ],
                            () => {
                                this.emitLine(
                                    "x->type = ",
                                    cJSON.cjsonType,
                                    ";",
                                );
                                if (
                                    cJSON.cjsonType === "cJSON_Array" &&
                                    cJSON.items !== undefined
                                ) {
                                    const level = 0;
                                    const child_level = 1;
                                    this.emitLine(
                                        cJSON.cType,
                                        " * x",
                                        child_level.toString(),
                                        " = list_create(false, NULL);",
                                    );
                                    this.emitBlock(
                                        [
                                            "if (NULL != x",
                                            child_level.toString(),
                                            ")",
                                        ],
                                        () => {
                                            this.emitLine(
                                                "cJSON * e",
                                                child_level.toString(),
                                                " = NULL;",
                                            );
                                            this.emitBlock(
                                                [
                                                    "cJSON_ArrayForEach(e",
                                                    child_level.toString(),
                                                    ", j",
                                                    level > 0
                                                        ? level.toString()
                                                        : "",
                                                    ")",
                                                ],
                                                () => {
                                                    const add = (
                                                        cJSON: TypeCJSON,
                                                        level: number,
                                                        child_level: number,
                                                    ) => {
                                                        if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                            "cJSON_Array"
                                                        ) {
                                                            this.emitParseNestedCollection(
                                                                type,
                                                                [
                                                                    "e",
                                                                    child_level.toString(),
                                                                ],
                                                                (nested) => {
                                                                    this.emitAddToCollection(
                                                                        type,
                                                                        [
                                                                            "x",
                                                                            child_level.toString(),
                                                                        ],
                                                                        [
                                                                            "e",
                                                                            child_level.toString(),
                                                                        ],
                                                                        nested,
                                                                    );
                                                                },
                                                            );
                                                        } else if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                            "cJSON_Map"
                                                        ) {
                                                            this.emitParseNestedCollection(
                                                                type,
                                                                [
                                                                    "e",
                                                                    child_level.toString(),
                                                                ],
                                                                (nested) => {
                                                                    this.emitAddToCollection(
                                                                        type,
                                                                        [
                                                                            "x",
                                                                            child_level.toString(),
                                                                        ],
                                                                        [
                                                                            "e",
                                                                            child_level.toString(),
                                                                        ],
                                                                        nested,
                                                                    );
                                                                },
                                                            );
                                                        } else if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                                "cJSON_Invalid" ||
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                                "cJSON_NULL"
                                                        ) {
                                                            this.emitLine(
                                                                "list_add_tail(x",
                                                                child_level.toString(),
                                                                ", (",
                                                                cJSON.items
                                                                    ?.cType,
                                                                " *)0xDEADBEEF, sizeof(",
                                                                cJSON.items
                                                                    ?.cType,
                                                                " *));",
                                                            );
                                                        } else if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                            "cJSON_String"
                                                        ) {
                                                            this.emitLine(
                                                                "list_add_tail(x",
                                                                child_level.toString(),
                                                                ", strdup(",
                                                                cJSON.items
                                                                    ?.getValue,
                                                                "(e",
                                                                child_level.toString(),
                                                                ")), sizeof(",
                                                                cJSON.items
                                                                    ?.cType,
                                                                " *));",
                                                            );
                                                        } else if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                                "cJSON_Object" ||
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                                "cJSON_Union"
                                                        ) {
                                                            this.emitLine(
                                                                "list_add_tail(x",
                                                                child_level.toString(),
                                                                ", ",
                                                                cJSON.items
                                                                    ?.getValue,
                                                                "(e",
                                                                child_level.toString(),
                                                                "), sizeof(",
                                                                cJSON.items
                                                                    ?.cType,
                                                                " *));",
                                                            );
                                                        } else {
                                                            this.emitLine(
                                                                // @ts-expect-error awaiting refactor
                                                                cJSON.items
                                                                    ?.cType,
                                                                " * tmp",
                                                                level > 0
                                                                    ? level.toString()
                                                                    : "",
                                                                " = cJSON_malloc(sizeof(",
                                                                cJSON.items
                                                                    ?.cType,
                                                                "));",
                                                            );
                                                            this.emitBlock(
                                                                [
                                                                    "if (NULL != tmp",
                                                                    level > 0
                                                                        ? level.toString()
                                                                        : "",
                                                                    ")",
                                                                ],
                                                                () => {
                                                                    this.emitLine(
                                                                        "* tmp",
                                                                        level >
                                                                            0
                                                                            ? level.toString()
                                                                            : "",
                                                                        " = ",
                                                                        // @ts-expect-error awaiting refactor
                                                                        cJSON
                                                                            .items
                                                                            ?.getValue,
                                                                        "(e",
                                                                        child_level.toString(),
                                                                        ");",
                                                                    );
                                                                    this.emitLine(
                                                                        "list_add_tail(x",
                                                                        child_level.toString(),
                                                                        ", tmp",
                                                                        level >
                                                                            0
                                                                            ? level.toString()
                                                                            : "",
                                                                        ", sizeof(",
                                                                        // @ts-expect-error awaiting refactor
                                                                        cJSON
                                                                            .items
                                                                            ?.cType,
                                                                        " *));",
                                                                    );
                                                                },
                                                            );
                                                        }
                                                    };

                                                    if (
                                                        cJSON.items?.isNullable
                                                    ) {
                                                        this.emitBlock(
                                                            [
                                                                "if (!cJSON_IsNull(e",
                                                                child_level.toString(),
                                                                "))",
                                                            ],
                                                            () => {
                                                                add(
                                                                    cJSON,
                                                                    level,
                                                                    child_level,
                                                                );
                                                            },
                                                        );
                                                        this.emitBlock(
                                                            ["else"],
                                                            () => {
                                                                this.emitLine(
                                                                    "list_add_tail(x",
                                                                    child_level.toString(),
                                                                    ", (void *)0xDEADBEEF, sizeof(void *));",
                                                                );
                                                            },
                                                        );
                                                    } else {
                                                        add(
                                                            cJSON,
                                                            level,
                                                            child_level,
                                                        );
                                                    }
                                                },
                                            );
                                            this.emitLine(
                                                "x->value.",
                                                this.nameForUnionMember(
                                                    unionType,
                                                    type,
                                                ),
                                                " = x",
                                                child_level.toString(),
                                                ";",
                                            );
                                        },
                                    );
                                } else if (
                                    cJSON.cjsonType === "cJSON_Map" &&
                                    cJSON.items !== undefined
                                ) {
                                    const level = 0;
                                    const child_level = 1;
                                    this.emitLine(
                                        cJSON.cType,
                                        " * x",
                                        child_level.toString(),
                                        " = hashtable_create(",
                                        this.hashtableSize,
                                        ", false);",
                                    );
                                    this.emitBlock(
                                        [
                                            "if (NULL != x",
                                            child_level.toString(),
                                            ")",
                                        ],
                                        () => {
                                            this.emitLine(
                                                "cJSON * e",
                                                child_level.toString(),
                                                " = NULL;",
                                            );
                                            this.emitBlock(
                                                [
                                                    "cJSON_ArrayForEach(e",
                                                    child_level.toString(),
                                                    ", j",
                                                    level > 0
                                                        ? level.toString()
                                                        : "",
                                                    ")",
                                                ],
                                                () => {
                                                    const add = (
                                                        cJSON: TypeCJSON,
                                                        level: number,
                                                        child_level: number,
                                                    ) => {
                                                        if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                            "cJSON_Array"
                                                        ) {
                                                            this.emitParseNestedCollection(
                                                                type,
                                                                [
                                                                    "e",
                                                                    child_level.toString(),
                                                                ],
                                                                (nested) => {
                                                                    this.emitAddToCollection(
                                                                        type,
                                                                        [
                                                                            "x",
                                                                            child_level.toString(),
                                                                        ],
                                                                        [
                                                                            "e",
                                                                            child_level.toString(),
                                                                        ],
                                                                        nested,
                                                                    );
                                                                },
                                                            );
                                                        } else if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                            "cJSON_Map"
                                                        ) {
                                                            this.emitParseNestedCollection(
                                                                type,
                                                                [
                                                                    "e",
                                                                    child_level.toString(),
                                                                ],
                                                                (nested) => {
                                                                    this.emitAddToCollection(
                                                                        type,
                                                                        [
                                                                            "x",
                                                                            child_level.toString(),
                                                                        ],
                                                                        [
                                                                            "e",
                                                                            child_level.toString(),
                                                                        ],
                                                                        nested,
                                                                    );
                                                                },
                                                            );
                                                        } else if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                                "cJSON_Invalid" ||
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                                "cJSON_NULL"
                                                        ) {
                                                            this.emitLine(
                                                                "hashtable_add(x",
                                                                child_level.toString(),
                                                                ", e",
                                                                child_level.toString(),
                                                                "->string, (",
                                                                cJSON.items
                                                                    ?.cType,
                                                                " *)0xDEADBEEF, sizeof(",
                                                                cJSON.items
                                                                    ?.cType,
                                                                " *));",
                                                            );
                                                        } else if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                            "cJSON_String"
                                                        ) {
                                                            this.emitLine(
                                                                "hashtable_add(x",
                                                                child_level.toString(),
                                                                ", e",
                                                                child_level.toString(),
                                                                "->string, strdup(",
                                                                cJSON.items
                                                                    ?.getValue,
                                                                "(e",
                                                                child_level.toString(),
                                                                ")), sizeof(",
                                                                cJSON.items
                                                                    ?.cType,
                                                                " *));",
                                                            );
                                                        } else if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                                "cJSON_Object" ||
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                                "cJSON_Union"
                                                        ) {
                                                            this.emitLine(
                                                                "hashtable_add(x",
                                                                child_level.toString(),
                                                                ", e",
                                                                child_level.toString(),
                                                                "->string, ",
                                                                cJSON.items
                                                                    ?.getValue,
                                                                "(e",
                                                                child_level.toString(),
                                                                "), sizeof(",
                                                                cJSON.items
                                                                    ?.cType,
                                                                " *));",
                                                            );
                                                        } else {
                                                            this.emitLine(
                                                                // @ts-expect-error awaiting refactor
                                                                cJSON.items
                                                                    ?.cType,
                                                                " * tmp",
                                                                level > 0
                                                                    ? level.toString()
                                                                    : "",
                                                                " = cJSON_malloc(sizeof(",
                                                                cJSON.items
                                                                    ?.cType,
                                                                "));",
                                                            );
                                                            this.emitBlock(
                                                                [
                                                                    "if (NULL != tmp",
                                                                    level > 0
                                                                        ? level.toString()
                                                                        : "",
                                                                    ")",
                                                                ],
                                                                () => {
                                                                    this.emitLine(
                                                                        "* tmp",
                                                                        level >
                                                                            0
                                                                            ? level.toString()
                                                                            : "",
                                                                        " = ",
                                                                        // @ts-expect-error awaiting refactor
                                                                        cJSON
                                                                            .items
                                                                            ?.getValue,
                                                                        "(e",
                                                                        child_level.toString(),
                                                                        ");",
                                                                    );
                                                                    this.emitLine(
                                                                        "hashtable_add(x",
                                                                        child_level.toString(),
                                                                        ", e",
                                                                        child_level.toString(),
                                                                        "->string, tmp",
                                                                        level >
                                                                            0
                                                                            ? level.toString()
                                                                            : "",
                                                                        ", sizeof(",
                                                                        // @ts-expect-error awaiting refactor
                                                                        cJSON
                                                                            .items
                                                                            ?.cType,
                                                                        " *));",
                                                                    );
                                                                },
                                                            );
                                                        }
                                                    };

                                                    if (
                                                        cJSON.items?.isNullable
                                                    ) {
                                                        this.emitBlock(
                                                            [
                                                                "if (!cJSON_IsNull(e",
                                                                child_level.toString(),
                                                                "))",
                                                            ],
                                                            () => {
                                                                add(
                                                                    cJSON,
                                                                    level,
                                                                    child_level,
                                                                );
                                                            },
                                                        );
                                                        this.emitBlock(
                                                            ["else"],
                                                            () => {
                                                                this.emitLine(
                                                                    "hashtable_add(x",
                                                                    child_level.toString(),
                                                                    ", e",
                                                                    child_level.toString(),
                                                                    "->string, (void *)0xDEADBEEF, sizeof(void *));",
                                                                );
                                                            },
                                                        );
                                                    } else {
                                                        add(
                                                            cJSON,
                                                            level,
                                                            child_level,
                                                        );
                                                    }
                                                },
                                            );
                                            this.emitLine(
                                                "x->value.",
                                                this.nameForUnionMember(
                                                    unionType,
                                                    type,
                                                ),
                                                " = x",
                                                child_level.toString(),
                                                ";",
                                            );
                                        },
                                    );
                                } else if (
                                    cJSON.cjsonType === "cJSON_Invalid" ||
                                    cJSON.cjsonType === "cJSON_NULL"
                                ) {
                                    this.emitLine(
                                        "x->value.",
                                        this.nameForUnionMember(
                                            unionType,
                                            type,
                                        ),
                                        " = (",
                                        cJSON.cType,
                                        " *)0xDEADBEEF;",
                                    );
                                } else if (cJSON.cjsonType === "cJSON_String") {
                                    this.emitLine(
                                        "x->value.",
                                        this.nameForUnionMember(
                                            unionType,
                                            type,
                                        ),
                                        " = strdup(",
                                        cJSON.getValue,
                                        "(j));",
                                    );
                                } else {
                                    this.emitLine(
                                        "x->value.",
                                        this.nameForUnionMember(
                                            unionType,
                                            type,
                                        ),
                                        " = ",
                                        cJSON.getValue,
                                        "(j);",
                                    );
                                    if (cJSON.cjsonType === "cJSON_Object") {
                                        this.emitLine(
                                            `if (NULL == x->value.${this.sourcelikeToString(this.nameForUnionMember(unionType, type))}) x->type = 0;`,
                                        );
                                    }
                                }
                            },
                        );
                        onFirst = false;
                    }
                    this.emitLine(
                        "if (0 == x->type) { cJSON_free(x); return NULL; }",
                    );
                });
                this.emitLine("return x;");
            },
        );
        this.emitUnionStringFunctions(renderedUnionName);
        this.ensureBlankLine();

        /* Create unionName to cJSON generator function */
        this.emitBlock(
            [
                "cJSON * cJSON_Create",
                unionName,
                "(",
                this.withConst(["struct ", unionName]),
                " * x)",
            ],
            () => {
                this.emitLine("cJSON * j = NULL;");
                this.emitBlock(["if (NULL != x)"], () => {
                    let onFirst = true;
                    if (hasNull !== null) {
                        this.emitBlock(["if (cJSON_NULL == x->type)"], () => {
                            this.emitLine("j = cJSON_CreateNull();");
                        });
                        onFirst = false;
                    }

                    for (const type of nonNulls) {
                        const cJSON = this.quicktypeTypeToCJSON(type, false);
                        this.emitBlock(
                            [
                                onFirst === true ? "if (" : "else if (",
                                cJSON.cjsonType,
                                " == x->type)",
                            ],
                            () => {
                                if (
                                    cJSON.cjsonType === "cJSON_Array" &&
                                    cJSON.items !== undefined
                                ) {
                                    const level = 0;
                                    const child_level = 1;
                                    this.emitLine(
                                        "cJSON * j",
                                        child_level.toString(),
                                        " = ",
                                        cJSON.createObject,
                                        "();",
                                    );
                                    this.emitBlock(
                                        [
                                            "if (NULL != j",
                                            child_level.toString(),
                                            ")",
                                        ],
                                        () => {
                                            this.emitLine(
                                                // @ts-expect-error awaiting refactor
                                                cJSON.items?.cType,
                                                " * x",
                                                child_level.toString(),
                                                " = list_get_head(x",
                                                level > 0
                                                    ? level.toString()
                                                    : "",
                                                "->value.",
                                                this.nameForUnionMember(
                                                    unionType,
                                                    type,
                                                ),
                                                ");",
                                            );
                                            this.emitBlock(
                                                [
                                                    "while (NULL != x",
                                                    child_level.toString(),
                                                    ")",
                                                ],
                                                () => {
                                                    const add = (
                                                        cJSON: TypeCJSON,
                                                        child_level: number,
                                                    ) => {
                                                        if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                            "cJSON_Array"
                                                        ) {
                                                            this.emitCreateNestedCollection(
                                                                type,
                                                                [
                                                                    "x",
                                                                    child_level.toString(),
                                                                ],
                                                                (nested) => {
                                                                    this.emitLine(
                                                                        "cJSON_AddItemToArray(",
                                                                        [
                                                                            "j",
                                                                            child_level.toString(),
                                                                        ],
                                                                        ", ",
                                                                        nested,
                                                                        ");",
                                                                    );
                                                                },
                                                            );
                                                        } else if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                            "cJSON_Map"
                                                        ) {
                                                            this.emitCreateNestedCollection(
                                                                type,
                                                                [
                                                                    "x",
                                                                    child_level.toString(),
                                                                ],
                                                                (nested) => {
                                                                    this.emitLine(
                                                                        "cJSON_AddItemToArray(",
                                                                        [
                                                                            "j",
                                                                            child_level.toString(),
                                                                        ],
                                                                        ", ",
                                                                        nested,
                                                                        ");",
                                                                    );
                                                                },
                                                            );
                                                        } else if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                            "cJSON_Invalid"
                                                        ) {
                                                            /* Nothing to do */
                                                        } else if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                            "cJSON_NULL"
                                                        ) {
                                                            this.emitLine(
                                                                "cJSON_AddItemToArray(j",
                                                                child_level.toString(),
                                                                ", ",
                                                                cJSON.items
                                                                    ?.createObject,
                                                                "());",
                                                            );
                                                        } else if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                                "cJSON_String" ||
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                                "cJSON_Object" ||
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                                "cJSON_Union"
                                                        ) {
                                                            this.emitLine(
                                                                "cJSON_AddItemToArray(j",
                                                                child_level.toString(),
                                                                ", ",
                                                                cJSON.items
                                                                    ?.createObject,
                                                                "(x",
                                                                child_level.toString(),
                                                                "));",
                                                            );
                                                        } else {
                                                            this.emitLine(
                                                                "cJSON_AddItemToArray(j",
                                                                child_level.toString(),
                                                                ", ",
                                                                // @ts-expect-error awaiting refactor
                                                                cJSON.items
                                                                    ?.createObject,
                                                                "(*x",
                                                                child_level.toString(),
                                                                "));",
                                                            );
                                                        }
                                                    };

                                                    if (
                                                        cJSON.items?.isNullable
                                                    ) {
                                                        this.emitBlock(
                                                            [
                                                                "if ((void *)0xDEADBEEF != x",
                                                                child_level.toString(),
                                                                ")",
                                                            ],
                                                            () => {
                                                                add(
                                                                    cJSON,
                                                                    child_level,
                                                                );
                                                            },
                                                        );
                                                        this.emitBlock(
                                                            ["else"],
                                                            () => {
                                                                this.emitLine(
                                                                    "cJSON_AddItemToArray(j",
                                                                    child_level.toString(),
                                                                    ", cJSON_CreateNull());",
                                                                );
                                                            },
                                                        );
                                                    } else {
                                                        add(cJSON, child_level);
                                                    }

                                                    this.emitLine(
                                                        "x",
                                                        child_level.toString(),
                                                        " = list_get_next(x",
                                                        level > 0
                                                            ? level.toString()
                                                            : "",
                                                        "->value.",
                                                        this.nameForUnionMember(
                                                            unionType,
                                                            type,
                                                        ),
                                                        ");",
                                                    );
                                                },
                                            );
                                            this.emitLine(
                                                "j = j",
                                                child_level.toString(),
                                                ";",
                                            );
                                        },
                                    );
                                } else if (
                                    cJSON.cjsonType === "cJSON_Map" &&
                                    cJSON.items !== undefined
                                ) {
                                    const level = 0;
                                    const child_level = 1;
                                    this.emitLine(
                                        "cJSON * j",
                                        child_level.toString(),
                                        " = ",
                                        cJSON.createObject,
                                        "();",
                                    );
                                    this.emitBlock(
                                        [
                                            "if (NULL != j",
                                            child_level.toString(),
                                            ")",
                                        ],
                                        () => {
                                            this.emitLine(
                                                "char **keys",
                                                child_level.toString(),
                                                " = NULL;",
                                            );
                                            this.emitLine(
                                                "size_t count",
                                                child_level.toString(),
                                                " = hashtable_get_keys(x",
                                                level > 0
                                                    ? level.toString()
                                                    : "",
                                                "->value.",
                                                this.nameForUnionMember(
                                                    unionType,
                                                    type,
                                                ),
                                                ", &keys",
                                                child_level.toString(),
                                                ");",
                                            );
                                            this.emitBlock(
                                                [
                                                    "if (NULL != keys",
                                                    child_level.toString(),
                                                    ")",
                                                ],
                                                () => {
                                                    this.emitBlock(
                                                        [
                                                            "for (size_t index",
                                                            child_level.toString(),
                                                            " = 0; index",
                                                            child_level.toString(),
                                                            " < count",
                                                            child_level.toString(),
                                                            "; index",
                                                            child_level.toString(),
                                                            "++)",
                                                        ],
                                                        () => {
                                                            this.emitLine(
                                                                // @ts-expect-error awaiting refactor
                                                                cJSON.items
                                                                    ?.cType,
                                                                " *x",
                                                                child_level.toString(),
                                                                " = hashtable_lookup(x",
                                                                level > 0
                                                                    ? level.toString()
                                                                    : "",
                                                                "->value.",
                                                                this.nameForUnionMember(
                                                                    unionType,
                                                                    type,
                                                                ),
                                                                ", keys",
                                                                child_level.toString(),
                                                                "[index",
                                                                child_level.toString(),
                                                                "]);",
                                                            );
                                                            const add = (
                                                                cJSON: TypeCJSON,
                                                                child_level: number,
                                                            ) => {
                                                                if (
                                                                    cJSON.items
                                                                        ?.cjsonType ===
                                                                    "cJSON_Array"
                                                                ) {
                                                                    this.emitCreateNestedCollection(
                                                                        type,
                                                                        [
                                                                            "x",
                                                                            child_level.toString(),
                                                                        ],
                                                                        (
                                                                            nested,
                                                                        ) => {
                                                                            this.emitLine(
                                                                                "cJSON_AddItemToObject(",
                                                                                [
                                                                                    "j",
                                                                                    child_level.toString(),
                                                                                ],
                                                                                ", ",
                                                                                [
                                                                                    "keys",
                                                                                    child_level.toString(),
                                                                                    "[index",
                                                                                    child_level.toString(),
                                                                                    "]",
                                                                                ],
                                                                                ", ",
                                                                                nested,
                                                                                ");",
                                                                            );
                                                                        },
                                                                    );
                                                                } else if (
                                                                    cJSON.items
                                                                        ?.cjsonType ===
                                                                    "cJSON_Map"
                                                                ) {
                                                                    this.emitCreateNestedCollection(
                                                                        type,
                                                                        [
                                                                            "x",
                                                                            child_level.toString(),
                                                                        ],
                                                                        (
                                                                            nested,
                                                                        ) => {
                                                                            this.emitLine(
                                                                                "cJSON_AddItemToObject(",
                                                                                [
                                                                                    "j",
                                                                                    child_level.toString(),
                                                                                ],
                                                                                ", ",
                                                                                [
                                                                                    "keys",
                                                                                    child_level.toString(),
                                                                                    "[index",
                                                                                    child_level.toString(),
                                                                                    "]",
                                                                                ],
                                                                                ", ",
                                                                                nested,
                                                                                ");",
                                                                            );
                                                                        },
                                                                    );
                                                                } else if (
                                                                    cJSON.items
                                                                        ?.cjsonType ===
                                                                    "cJSON_Invalid"
                                                                ) {
                                                                    /* Nothing to do */
                                                                } else if (
                                                                    cJSON.items
                                                                        ?.cjsonType ===
                                                                    "cJSON_NULL"
                                                                ) {
                                                                    this.emitLine(
                                                                        cJSON.addToObject,
                                                                        "(j",
                                                                        child_level.toString(),
                                                                        ", keys",
                                                                        child_level.toString(),
                                                                        "[index",
                                                                        child_level.toString(),
                                                                        "], ",
                                                                        cJSON
                                                                            .items
                                                                            ?.createObject,
                                                                        "());",
                                                                    );
                                                                } else if (
                                                                    cJSON.items
                                                                        ?.cjsonType ===
                                                                        "cJSON_String" ||
                                                                    cJSON.items
                                                                        ?.cjsonType ===
                                                                        "cJSON_Object" ||
                                                                    cJSON.items
                                                                        ?.cjsonType ===
                                                                        "cJSON_Union"
                                                                ) {
                                                                    this.emitLine(
                                                                        cJSON.addToObject,
                                                                        "(j",
                                                                        child_level.toString(),
                                                                        ", keys",
                                                                        child_level.toString(),
                                                                        "[index",
                                                                        child_level.toString(),
                                                                        "], ",
                                                                        cJSON
                                                                            .items
                                                                            ?.createObject,
                                                                        "(x",
                                                                        child_level.toString(),
                                                                        "));",
                                                                    );
                                                                } else {
                                                                    this.emitLine(
                                                                        cJSON.addToObject,
                                                                        "(j",
                                                                        child_level.toString(),
                                                                        ", keys",
                                                                        child_level.toString(),
                                                                        "[index",
                                                                        child_level.toString(),
                                                                        "], ",
                                                                        // @ts-expect-error awaiting refactor
                                                                        cJSON
                                                                            .items
                                                                            ?.createObject,
                                                                        "(*x",
                                                                        child_level.toString(),
                                                                        "));",
                                                                    );
                                                                }
                                                            };

                                                            if (
                                                                cJSON.items
                                                                    ?.isNullable
                                                            ) {
                                                                this.emitBlock(
                                                                    [
                                                                        "if ((void *)0xDEADBEEF != x",
                                                                        child_level.toString(),
                                                                        ")",
                                                                    ],
                                                                    () => {
                                                                        add(
                                                                            cJSON,
                                                                            child_level,
                                                                        );
                                                                    },
                                                                );
                                                                this.emitBlock(
                                                                    ["else"],
                                                                    () => {
                                                                        this.emitLine(
                                                                            cJSON.addToObject,
                                                                            "(j",
                                                                            child_level.toString(),
                                                                            ", keys",
                                                                            child_level.toString(),
                                                                            "[index",
                                                                            child_level.toString(),
                                                                            "], cJSON_CreateNull());",
                                                                        );
                                                                    },
                                                                );
                                                            } else {
                                                                add(
                                                                    cJSON,
                                                                    child_level,
                                                                );
                                                            }
                                                        },
                                                    );
                                                    this.emitLine(
                                                        "cJSON_free(keys",
                                                        child_level.toString(),
                                                        ");",
                                                    );
                                                },
                                            );
                                            this.emitLine(
                                                "j = j",
                                                child_level.toString(),
                                                ";",
                                            );
                                        },
                                    );
                                } else if (
                                    cJSON.cjsonType === "cJSON_Invalid"
                                ) {
                                    /* Nothing to do */
                                } else if (cJSON.cjsonType === "cJSON_NULL") {
                                    this.emitLine(
                                        "j = ",
                                        cJSON.createObject,
                                        "();",
                                    );
                                } else {
                                    this.emitLine(
                                        "j = ",
                                        cJSON.createObject,
                                        "(x->value.",
                                        this.nameForUnionMember(
                                            unionType,
                                            type,
                                        ),
                                        ");",
                                    );
                                }
                            },
                        );
                        onFirst = false;
                    }
                });
                this.emitLine("return j;");
            },
        );
        this.ensureBlankLine();

        /* Create unionName delete function */
        this.emitBlock(
            ["void cJSON_Delete", unionName, "(struct ", unionName, " * x)"],
            () => {
                this.emitBlock(["if (NULL != x)"], () => {
                    let onFirst = true;
                    for (const type of nonNulls) {
                        const cJSON = this.quicktypeTypeToCJSON(type, false);
                        this.emitBlock(
                            [
                                onFirst === true ? "if (" : "else if (",
                                cJSON.cjsonType,
                                " == x->type)",
                            ],
                            () => {
                                if (
                                    cJSON.cjsonType === "cJSON_Array" &&
                                    cJSON.items !== undefined
                                ) {
                                    const level = 0;
                                    const child_level = 1;
                                    this.emitBlock(
                                        [
                                            "if (NULL != x",
                                            level > 0 ? level.toString() : "",
                                            "->value.",
                                            this.nameForUnionMember(
                                                unionType,
                                                type,
                                            ),
                                            ")",
                                        ],
                                        () => {
                                            this.emitLine(
                                                // @ts-expect-error awaiting refactor
                                                cJSON.items?.cType,
                                                " * x",
                                                child_level.toString(),
                                                " = list_get_head(x",
                                                level > 0
                                                    ? level.toString()
                                                    : "",
                                                "->value.",
                                                this.nameForUnionMember(
                                                    unionType,
                                                    type,
                                                ),
                                                ");",
                                            );
                                            this.emitBlock(
                                                [
                                                    "while (NULL != x",
                                                    child_level.toString(),
                                                    ")",
                                                ],
                                                () => {
                                                    if (
                                                        cJSON.items
                                                            ?.cjsonType ===
                                                        "cJSON_Array"
                                                    ) {
                                                        this.emitDeleteNestedCollection(
                                                            type,
                                                            [
                                                                "x",
                                                                child_level.toString(),
                                                            ],
                                                        );
                                                    } else if (
                                                        cJSON.items
                                                            ?.cjsonType ===
                                                        "cJSON_Map"
                                                    ) {
                                                        this.emitDeleteNestedCollection(
                                                            type,
                                                            [
                                                                "x",
                                                                child_level.toString(),
                                                            ],
                                                        );
                                                    } else if (
                                                        cJSON.items
                                                            ?.cjsonType ===
                                                            "cJSON_Invalid" ||
                                                        cJSON.items
                                                            ?.cjsonType ===
                                                            "cJSON_NULL"
                                                    ) {
                                                        /* Nothing to do */
                                                    } else if (
                                                        cJSON.items?.isNullable
                                                    ) {
                                                        this.emitBlock(
                                                            [
                                                                "if ((void *)0xDEADBEEF != x",
                                                                child_level.toString(),
                                                                ")",
                                                            ],
                                                            () => {
                                                                this.emitLine(
                                                                    // @ts-expect-error awaiting refactor
                                                                    cJSON.items
                                                                        ?.deleteType,
                                                                    "(x",
                                                                    child_level.toString(),
                                                                    ");",
                                                                );
                                                            },
                                                        );
                                                    } else {
                                                        this.emitLine(
                                                            // @ts-expect-error awaiting refactor
                                                            cJSON.items
                                                                ?.deleteType,
                                                            "(x",
                                                            child_level.toString(),
                                                            ");",
                                                        );
                                                    }

                                                    this.emitLine(
                                                        "x",
                                                        child_level.toString(),
                                                        " = list_get_next(x",
                                                        level > 0
                                                            ? level.toString()
                                                            : "",
                                                        "->value.",
                                                        this.nameForUnionMember(
                                                            unionType,
                                                            type,
                                                        ),
                                                        ");",
                                                    );
                                                },
                                            );
                                            this.emitLine(
                                                cJSON.deleteType,
                                                "(x",
                                                level > 0
                                                    ? level.toString()
                                                    : "",
                                                "->value.",
                                                this.nameForUnionMember(
                                                    unionType,
                                                    type,
                                                ),
                                                ");",
                                            );
                                        },
                                    );
                                } else if (
                                    cJSON.cjsonType === "cJSON_Map" &&
                                    cJSON.items !== undefined
                                ) {
                                    const level = 0;
                                    const child_level = 1;
                                    this.emitBlock(
                                        [
                                            "if (NULL != x",
                                            level > 0 ? level.toString() : "",
                                            "->value.",
                                            this.nameForUnionMember(
                                                unionType,
                                                type,
                                            ),
                                            ")",
                                        ],
                                        () => {
                                            this.emitLine(
                                                "char **keys",
                                                child_level.toString(),
                                                " = NULL;",
                                            );
                                            this.emitLine(
                                                "size_t count",
                                                child_level.toString(),
                                                " = hashtable_get_keys(x",
                                                level > 0
                                                    ? level.toString()
                                                    : "",
                                                "->value.",
                                                this.nameForUnionMember(
                                                    unionType,
                                                    type,
                                                ),
                                                ", &keys",
                                                child_level.toString(),
                                                ");",
                                            );
                                            this.emitBlock(
                                                [
                                                    "if (NULL != keys",
                                                    child_level.toString(),
                                                    ")",
                                                ],
                                                () => {
                                                    this.emitBlock(
                                                        [
                                                            "for (size_t index",
                                                            child_level.toString(),
                                                            " = 0; index",
                                                            child_level.toString(),
                                                            " < count",
                                                            child_level.toString(),
                                                            "; index",
                                                            child_level.toString(),
                                                            "++)",
                                                        ],
                                                        () => {
                                                            this.emitLine(
                                                                // @ts-expect-error awaiting refactor
                                                                cJSON.items
                                                                    ?.cType,
                                                                " *x",
                                                                child_level.toString(),
                                                                " = hashtable_lookup(x",
                                                                level > 0
                                                                    ? level.toString()
                                                                    : "",
                                                                "->value.",
                                                                this.nameForUnionMember(
                                                                    unionType,
                                                                    type,
                                                                ),
                                                                ", keys",
                                                                child_level.toString(),
                                                                "[index",
                                                                child_level.toString(),
                                                                "]);",
                                                            );
                                                            this.emitBlock(
                                                                [
                                                                    "if (NULL != x",
                                                                    child_level.toString(),
                                                                    ")",
                                                                ],
                                                                () => {
                                                                    if (
                                                                        cJSON
                                                                            .items
                                                                            ?.cjsonType ===
                                                                        "cJSON_Array"
                                                                    ) {
                                                                        this.emitDeleteNestedCollection(
                                                                            type,
                                                                            [
                                                                                "x",
                                                                                child_level.toString(),
                                                                            ],
                                                                        );
                                                                    } else if (
                                                                        cJSON
                                                                            .items
                                                                            ?.cjsonType ===
                                                                        "cJSON_Map"
                                                                    ) {
                                                                        this.emitDeleteNestedCollection(
                                                                            type,
                                                                            [
                                                                                "x",
                                                                                child_level.toString(),
                                                                            ],
                                                                        );
                                                                    } else if (
                                                                        cJSON
                                                                            .items
                                                                            ?.cjsonType ===
                                                                            "cJSON_Invalid" ||
                                                                        cJSON
                                                                            .items
                                                                            ?.cjsonType ===
                                                                            "cJSON_NULL"
                                                                    ) {
                                                                        /* Nothing to do */
                                                                    } else if (
                                                                        cJSON
                                                                            .items
                                                                            ?.isNullable
                                                                    ) {
                                                                        this.emitBlock(
                                                                            [
                                                                                "if ((void *)0xDEADBEEF != x",
                                                                                child_level.toString(),
                                                                                ")",
                                                                            ],
                                                                            () => {
                                                                                this.emitLine(
                                                                                    // @ts-expect-error awaiting refactor
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.deleteType,
                                                                                    "(x",
                                                                                    child_level.toString(),
                                                                                    ");",
                                                                                );
                                                                            },
                                                                        );
                                                                    } else {
                                                                        this.emitLine(
                                                                            // @ts-expect-error awaiting refactor
                                                                            cJSON
                                                                                .items
                                                                                ?.deleteType,
                                                                            "(x",
                                                                            child_level.toString(),
                                                                            ");",
                                                                        );
                                                                    }
                                                                },
                                                            );
                                                        },
                                                    );
                                                    this.emitLine(
                                                        "cJSON_free(keys",
                                                        child_level.toString(),
                                                        ");",
                                                    );
                                                },
                                            );
                                            this.emitLine(
                                                cJSON.deleteType,
                                                "(x",
                                                level > 0
                                                    ? level.toString()
                                                    : "",
                                                "->value.",
                                                this.nameForUnionMember(
                                                    unionType,
                                                    type,
                                                ),
                                                ");",
                                            );
                                        },
                                    );
                                } else if (
                                    cJSON.cjsonType === "cJSON_Invalid" ||
                                    cJSON.cjsonType === "cJSON_NULL"
                                ) {
                                    /* Nothing to do */
                                } else if (
                                    cJSON.cjsonType === "cJSON_String" ||
                                    cJSON.cjsonType === "cJSON_Object" ||
                                    cJSON.cjsonType === "cJSON_Union"
                                ) {
                                    this.emitLine(
                                        cJSON.deleteType,
                                        "(x->value.",
                                        this.nameForUnionMember(
                                            unionType,
                                            type,
                                        ),
                                        ");",
                                    );
                                } else {
                                    /* Nothing to do */
                                }
                            },
                        );
                        onFirst = false;
                    }

                    this.emitLine("cJSON_free(x);");
                });
            },
        );
        this.ensureBlankLine();
    }

    /**
     * Function called to create a class header files with types and generators
     * @param classType: class type
     */
    protected emitClass(classType: ClassType): void {
        /* Create file */
        const className = this.nameForNamedType(classType);
        const headerFilename = this.sourcelikeToString(className).concat(".h");
        this.includes.push(headerFilename);
        this.startHeaderFile(headerFilename);

        /* Create includes */
        this.emitIncludes(classType, this.sourcelikeToString(headerFilename));

        /* Create types */
        this.emitClassTypedef(classType);

        /* Create prototypes */
        this.emitClassPrototypes(classType);

        if (!this._options.headerOnly) {
            /* Close header file */
            this.finishHeaderFile();

            /* Create source file */
            this.startSourceFile(headerFilename);
        }

        /* Create functions */
        this.emitClassFunctions(classType);

        this.finishCurrentFile();
    }

    /**
     * Function called to create class typedef
     * @param classType: class type
     */
    protected emitClassTypedef(classType: ClassType): void {
        const className = this.nameForNamedType(classType);

        this.emitDescription(this.descriptionForType(classType));
        this.emitBlock(
            ["struct ", className],
            () => {
                this.forEachClassProperty(
                    classType,
                    "none",
                    (name, jsonName, property) => {
                        this.emitDescription(
                            this.descriptionForClassProperty(
                                classType,
                                jsonName,
                            ),
                        );
                        const cJSON = this.quicktypeTypeToCJSON(
                            property.type,
                            property.isOptional,
                        );
                        this.emitLine(
                            cJSON.cType,
                            cJSON.optionalQualifier !== "" ? " " : "",
                            cJSON.optionalQualifier,
                            " ",
                            name,
                            ";",
                        );
                    },
                );
            },
            "",
            true,
        );
        this.ensureBlankLine();
        this.emitTypedefAlias(classType, className);
    }

    /**
     * Function called to create class prototypes
     * @param classType: class type
     */
    protected emitClassPrototypes(classType: ClassType): void {
        const className = this.nameForNamedType(classType);

        this.emitLine(
            "struct ",
            className,
            " * cJSON_Parse",
            className,
            "(",
            this.withConst("char"),
            " * s);",
        );
        this.emitLine(
            "struct ",
            className,
            " * cJSON_Get",
            className,
            "Value(",
            this.withConst("cJSON"),
            " * j);",
        );
        this.emitLine(
            "cJSON * cJSON_Create",
            className,
            "(",
            this.withConst(["struct ", className]),
            " * x);",
        );
        this.emitLine(
            "char * cJSON_Print",
            className,
            "(",
            this.withConst(["struct ", className]),
            " * x);",
        );
        this.emitLine(
            "void cJSON_Delete",
            className,
            "(struct ",
            className,
            " * x);",
        );
        this.ensureBlankLine();
    }

    /**
     * Function called to create class functions
     * @param classType: class type
     */
    protected emitClassFunctions(classType: ClassType): void {
        const className = this.nameForNamedType(classType);

        /* Create string to className generator function */
        this.emitBlock(
            [
                "struct ",
                className,
                " * cJSON_Parse",
                className,
                "(",
                this.withConst("char"),
                " * s)",
            ],
            () => {
                this.emitLine("struct ", className, " * x = NULL;");
                this.emitBlock(["if (NULL != s)"], () => {
                    this.emitLine("cJSON * j = cJSON_Parse(s);");
                    this.emitBlock(["if (NULL != j)"], () => {
                        this.emitLine("x = cJSON_Get", className, "Value(j);");
                        this.emitLine("cJSON_Delete(j);");
                    });
                });
                this.emitLine("return x;");
            },
        );
        this.ensureBlankLine();

        /* Create cJSON to className generator function */
        this.emitBlock(
            [
                "struct ",
                className,
                " * cJSON_Get",
                className,
                "Value(",
                this.withConst("cJSON"),
                " * j)",
            ],
            () => {
                this.emitLine("struct ", className, " * x = NULL;");
                this.emitBlock(["if (NULL != j)"], () => {
                    this.emitBlock(
                        [
                            "if (NULL != (x = cJSON_malloc(sizeof(struct ",
                            className,
                            "))))",
                        ],
                        () => {
                            this.emitLine(
                                "memset(x, 0, sizeof(struct ",
                                className,
                                "));",
                            );
                            const recur = (type: Type, level: number) => {
                                if (type instanceof ArrayType) {
                                    const child_level = level + 1;
                                    const cJSON = this.quicktypeTypeToCJSON(
                                        type.items,
                                        false,
                                    );
                                    this.emitLine(
                                        "list_t * x",
                                        child_level.toString(),
                                        " = list_create(false, NULL);",
                                    );
                                    this.emitBlock(
                                        [
                                            "if (NULL != x",
                                            child_level.toString(),
                                            ")",
                                        ],
                                        () => {
                                            this.emitLine(
                                                "cJSON * e",
                                                child_level.toString(),
                                                " = NULL;",
                                            );
                                            this.emitBlock(
                                                [
                                                    "cJSON_ArrayForEach(e",
                                                    child_level.toString(),
                                                    ", e",
                                                    level.toString(),
                                                    ")",
                                                ],
                                                () => {
                                                    if (
                                                        cJSON.cjsonType ===
                                                        "cJSON_Array"
                                                    ) {
                                                        const child_level2 =
                                                            child_level + 1;
                                                        recur(
                                                            type.items,
                                                            child_level,
                                                        );
                                                        this.emitLine(
                                                            "list_add_tail(x",
                                                            child_level.toString(),
                                                            ", x",
                                                            child_level2.toString(),
                                                            ", sizeof(",
                                                            // @ts-expect-error awaiting refactor
                                                            cJSON.items?.cType,
                                                            " *));",
                                                        );
                                                    } else if (
                                                        cJSON.cjsonType ===
                                                        "cJSON_Map"
                                                    ) {
                                                        this.emitParseNestedCollection(
                                                            type,
                                                            [
                                                                "e",
                                                                child_level.toString(),
                                                            ],
                                                            (nested) => {
                                                                this.emitAddToCollection(
                                                                    type,
                                                                    [
                                                                        "x",
                                                                        child_level.toString(),
                                                                    ],
                                                                    [
                                                                        "e",
                                                                        child_level.toString(),
                                                                    ],
                                                                    nested,
                                                                );
                                                            },
                                                        );
                                                    } else if (
                                                        cJSON.cjsonType ===
                                                            "cJSON_Invalid" ||
                                                        cJSON.cjsonType ===
                                                            "cJSON_NULL"
                                                    ) {
                                                        this.emitLine(
                                                            "list_add_tail(x",
                                                            child_level.toString(),
                                                            ", (",
                                                            cJSON.cType,
                                                            " *)0xDEADBEEF, sizeof(",
                                                            cJSON.cType,
                                                            " *));",
                                                        );
                                                    } else if (
                                                        cJSON.cjsonType ===
                                                        "cJSON_String"
                                                    ) {
                                                        this.emitLine(
                                                            "list_add_tail(x",
                                                            child_level.toString(),
                                                            ", strdup(",
                                                            cJSON.getValue,
                                                            "(e",
                                                            child_level.toString(),
                                                            ")), sizeof(",
                                                            cJSON.cType,
                                                            " *));",
                                                        );
                                                    } else if (
                                                        cJSON.cjsonType ===
                                                            "cJSON_Object" ||
                                                        cJSON.cjsonType ===
                                                            "cJSON_Union"
                                                    ) {
                                                        this.emitLine(
                                                            "list_add_tail(x",
                                                            child_level.toString(),
                                                            ", ",
                                                            cJSON.getValue,
                                                            "(e",
                                                            child_level.toString(),
                                                            "), sizeof(",
                                                            cJSON.cType,
                                                            " *));",
                                                        );
                                                    } else {
                                                        this.emitLine(
                                                            cJSON.cType,
                                                            " * tmp",
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            " = cJSON_malloc(sizeof(",
                                                            cJSON.cType,
                                                            "));",
                                                        );
                                                        this.emitBlock(
                                                            [
                                                                "if (NULL != tmp",
                                                                level > 0
                                                                    ? level.toString()
                                                                    : "",
                                                                ")",
                                                            ],
                                                            () => {
                                                                this.emitLine(
                                                                    "* tmp",
                                                                    level > 0
                                                                        ? level.toString()
                                                                        : "",
                                                                    " = ",
                                                                    cJSON.getValue,
                                                                    "(e",
                                                                    child_level.toString(),
                                                                    ");",
                                                                );
                                                                this.emitLine(
                                                                    "list_add_tail(x",
                                                                    child_level.toString(),
                                                                    ", tmp",
                                                                    level > 0
                                                                        ? level.toString()
                                                                        : "",
                                                                    ", sizeof(",
                                                                    cJSON.cType,
                                                                    " *));",
                                                                );
                                                            },
                                                        );
                                                    }
                                                },
                                            );
                                        },
                                    );
                                } else if (type instanceof ClassType) {
                                    this.forEachClassProperty(
                                        type,
                                        "none",
                                        (name, jsonName, property) => {
                                            jsonName = cStringEscape(jsonName);
                                            const cJSON =
                                                this.quicktypeTypeToCJSON(
                                                    property.type,
                                                    property.isOptional,
                                                );
                                            const object = `j${level > 0 ? level.toString() : ""}`;
                                            const value = `cJSON_GetObjectItemCaseSensitive(${object}, "${jsonName}")`;
                                            const [minimum, maximum] =
                                                minMaxValueForType(
                                                    property.type,
                                                ) ?? [];
                                            const [minItems, maxItems] =
                                                minMaxItemsForType(
                                                    property.type,
                                                ) ?? [];
                                            const pattern = patternForType(
                                                property.type,
                                            );
                                            const [minLength, maxLength] =
                                                minMaxLengthForType(
                                                    property.type,
                                                ) ?? [];
                                            if (!property.isOptional) {
                                                this.emitLine(
                                                    `if (!cJSON_HasObjectItem(${object}, "${jsonName}")) { cJSON_Delete${this.sourcelikeToString(className)}(x); return NULL; }`,
                                                );
                                            }
                                            this.emitBlock(
                                                !cJSON.isNullable
                                                    ? [
                                                          "if (cJSON_HasObjectItem(j",
                                                          level > 0
                                                              ? level.toString()
                                                              : "",
                                                          ', "',
                                                          jsonName,
                                                          '"))',
                                                      ]
                                                    : [
                                                          "if ((cJSON_HasObjectItem(j",
                                                          level > 0
                                                              ? level.toString()
                                                              : "",
                                                          ', "',
                                                          jsonName,
                                                          '")) && (!cJSON_IsNull(cJSON_GetObjectItemCaseSensitive(j',
                                                          level > 0
                                                              ? level.toString()
                                                              : "",
                                                          ', "',
                                                          jsonName,
                                                          '"))))',
                                                      ],
                                                () => {
                                                    if (cJSON.isType !== "") {
                                                        this.emitLine(
                                                            `if (!${this.sourcelikeToString(cJSON.isType)}(${value})) { cJSON_Delete${this.sourcelikeToString(className)}(x); return NULL; }`,
                                                        );
                                                    }
                                                    if (minimum !== undefined) {
                                                        this.emitLine(
                                                            `if (${value}->valuedouble < ${minimum}) { cJSON_Delete${this.sourcelikeToString(className)}(x); return NULL; }`,
                                                        );
                                                    }
                                                    if (maximum !== undefined) {
                                                        this.emitLine(
                                                            `if (${value}->valuedouble > ${maximum}) { cJSON_Delete${this.sourcelikeToString(className)}(x); return NULL; }`,
                                                        );
                                                    }
                                                    if (minItems !== undefined)
                                                        this.emitLine(
                                                            `if (cJSON_GetArraySize(${value}) < ${minItems}) { cJSON_Delete${this.sourcelikeToString(className)}(x); return NULL; }`,
                                                        );
                                                    if (maxItems !== undefined)
                                                        this.emitLine(
                                                            `if (cJSON_GetArraySize(${value}) > ${maxItems}) { cJSON_Delete${this.sourcelikeToString(className)}(x); return NULL; }`,
                                                        );
                                                    if (pattern !== undefined) {
                                                        this.emitLine(
                                                            `regex_t regex; regcomp(&regex, "${stringEscape(pattern)}", REG_EXTENDED); if (regexec(&regex, ${value}->valuestring, 0, NULL, 0)) { regfree(&regex); cJSON_Delete${this.sourcelikeToString(className)}(x); return NULL; } regfree(&regex);`,
                                                        );
                                                    }
                                                    if (minLength !== undefined)
                                                        this.emitLine(
                                                            `if (quicktype_strlen_codepoints(${value}->valuestring) < ${minLength}) { cJSON_Delete${this.sourcelikeToString(className)}(x); return NULL; }`,
                                                        );
                                                    if (maxLength !== undefined)
                                                        this.emitLine(
                                                            `if (quicktype_strlen_codepoints(${value}->valuestring) > ${maxLength}) { cJSON_Delete${this.sourcelikeToString(className)}(x); return NULL; }`,
                                                        );
                                                    if (
                                                        cJSON.cjsonType ===
                                                        "cJSON_Enum"
                                                    ) {
                                                        const object = `j${level > 0 ? level.toString() : ""}`;
                                                        const value = `cJSON_GetObjectItemCaseSensitive(${object}, "${jsonName}")`;
                                                        // Enum getters return zero for unknown strings, so
                                                        // every direct enum property needs this guard.
                                                        this.emitLine(
                                                            `if (!cJSON_IsString(${value}) || 0 == ${this.sourcelikeToString(cJSON.getValue)}(${value})) { cJSON_Delete${this.sourcelikeToString(className)}(x); return NULL; }`,
                                                        );
                                                    }
                                                    if (
                                                        cJSON.cjsonType ===
                                                            "cJSON_Array" &&
                                                        cJSON.items !==
                                                            undefined
                                                    ) {
                                                        const child_level =
                                                            level + 1;
                                                        this.emitLine(
                                                            cJSON.cType,
                                                            " * x",
                                                            child_level.toString(),
                                                            " = list_create(false, NULL);",
                                                        );
                                                        this.emitBlock(
                                                            [
                                                                "if (NULL != x",
                                                                child_level.toString(),
                                                                ")",
                                                            ],
                                                            () => {
                                                                this.emitLine(
                                                                    "cJSON * e",
                                                                    child_level.toString(),
                                                                    " = NULL;",
                                                                );
                                                                this.emitLine(
                                                                    "cJSON * j",
                                                                    child_level.toString(),
                                                                    " = cJSON_GetObjectItemCaseSensitive(j",
                                                                    level > 0
                                                                        ? level.toString()
                                                                        : "",
                                                                    ', "',
                                                                    jsonName,
                                                                    '");',
                                                                );
                                                                this.emitBlock(
                                                                    [
                                                                        "cJSON_ArrayForEach(e",
                                                                        child_level.toString(),
                                                                        ", j",
                                                                        child_level.toString(),
                                                                        ")",
                                                                    ],
                                                                    () => {
                                                                        const add =
                                                                            (
                                                                                type: Type,
                                                                                cJSON: TypeCJSON,
                                                                                level: number,
                                                                                child_level: number,
                                                                            ) => {
                                                                                if (
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_Array" &&
                                                                                    !this.hasNullableArrayItem(
                                                                                        cJSON.items,
                                                                                    )
                                                                                ) {
                                                                                    if (
                                                                                        type instanceof
                                                                                        ArrayType
                                                                                    ) {
                                                                                        const child_level2 =
                                                                                            child_level +
                                                                                            1;
                                                                                        recur(
                                                                                            type.items,
                                                                                            child_level,
                                                                                        );
                                                                                        this.emitLine(
                                                                                            "list_add_tail(x",
                                                                                            child_level.toString(),
                                                                                            ", x",
                                                                                            child_level2.toString(),
                                                                                            ", sizeof(",
                                                                                            cJSON
                                                                                                .items
                                                                                                ?.cType,
                                                                                            " *));",
                                                                                        );
                                                                                    } else {
                                                                                        panic(
                                                                                            "Invalid type",
                                                                                        );
                                                                                    }
                                                                                } else if (
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_Map" ||
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_Array"
                                                                                ) {
                                                                                    this.emitParseNestedCollection(
                                                                                        property.type,
                                                                                        [
                                                                                            "e",
                                                                                            child_level.toString(),
                                                                                        ],
                                                                                        (
                                                                                            nested,
                                                                                        ) => {
                                                                                            this.emitAddToCollection(
                                                                                                property.type,
                                                                                                [
                                                                                                    "x",
                                                                                                    child_level.toString(),
                                                                                                ],
                                                                                                [
                                                                                                    "e",
                                                                                                    child_level.toString(),
                                                                                                ],
                                                                                                nested,
                                                                                            );
                                                                                        },
                                                                                    );
                                                                                } else if (
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_Invalid" ||
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_NULL"
                                                                                ) {
                                                                                    this.emitLine(
                                                                                        "list_add_tail(x",
                                                                                        child_level.toString(),
                                                                                        ", (",
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.cType,
                                                                                        " *)0xDEADBEEF, sizeof(",
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.cType,
                                                                                        " *));",
                                                                                    );
                                                                                } else if (
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                    "cJSON_String"
                                                                                ) {
                                                                                    this.emitLine(
                                                                                        "list_add_tail(x",
                                                                                        child_level.toString(),
                                                                                        ", strdup(",
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.getValue,
                                                                                        "(e",
                                                                                        child_level.toString(),
                                                                                        ")), sizeof(",
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.cType,
                                                                                        " *));",
                                                                                    );
                                                                                } else if (
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_Object" ||
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_Union"
                                                                                ) {
                                                                                    const item = `item${child_level}`;
                                                                                    if (
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.cjsonType ===
                                                                                        "cJSON_Object"
                                                                                    ) {
                                                                                        this.emitLine(
                                                                                            `if (!cJSON_IsObject(e${child_level})) { x${level > 0 ? level.toString() : ""}->${this.sourcelikeToString(name)} = x${child_level}; cJSON_Delete${this.sourcelikeToString(className)}(x); return NULL; }`,
                                                                                        );
                                                                                    }
                                                                                    this.emitLine(
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.cType,
                                                                                        " * ",
                                                                                        item,
                                                                                        " = ",
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.getValue,
                                                                                        "(e",
                                                                                        child_level.toString(),
                                                                                        ");",
                                                                                    );
                                                                                    this.emitLine(
                                                                                        `if (NULL == ${item}) { x${level > 0 ? level.toString() : ""}->${this.sourcelikeToString(name)} = x${child_level}; cJSON_Delete${this.sourcelikeToString(className)}(x); return NULL; }`,
                                                                                    );
                                                                                    this.emitLine(
                                                                                        "list_add_tail(x",
                                                                                        child_level.toString(),
                                                                                        ", ",
                                                                                        item,
                                                                                        ", sizeof(",
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.cType,
                                                                                        " *));",
                                                                                    );
                                                                                } else {
                                                                                    this.emitLine(
                                                                                        // @ts-expect-error awaiting refactor
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.cType,
                                                                                        " * tmp",
                                                                                        level >
                                                                                            0
                                                                                            ? level.toString()
                                                                                            : "",
                                                                                        " = cJSON_malloc(sizeof(",
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.cType,
                                                                                        "));",
                                                                                    );
                                                                                    this.emitBlock(
                                                                                        [
                                                                                            "if (NULL != tmp",
                                                                                            level >
                                                                                            0
                                                                                                ? level.toString()
                                                                                                : "",
                                                                                            ")",
                                                                                        ],
                                                                                        () => {
                                                                                            this.emitLine(
                                                                                                "* tmp",
                                                                                                level >
                                                                                                    0
                                                                                                    ? level.toString()
                                                                                                    : "",
                                                                                                " = ",
                                                                                                // @ts-expect-error awaiting refactor
                                                                                                cJSON
                                                                                                    .items
                                                                                                    ?.getValue,
                                                                                                "(e",
                                                                                                child_level.toString(),
                                                                                                ");",
                                                                                            );
                                                                                            this.emitLine(
                                                                                                "list_add_tail(x",
                                                                                                child_level.toString(),
                                                                                                ", tmp",
                                                                                                level >
                                                                                                    0
                                                                                                    ? level.toString()
                                                                                                    : "",
                                                                                                ", sizeof(",
                                                                                                // @ts-expect-error awaiting refactor
                                                                                                cJSON
                                                                                                    .items
                                                                                                    ?.cType,
                                                                                                " *));",
                                                                                            );
                                                                                        },
                                                                                    );
                                                                                }
                                                                            };

                                                                        if (
                                                                            cJSON
                                                                                .items
                                                                                ?.isNullable
                                                                        ) {
                                                                            this.emitBlock(
                                                                                [
                                                                                    "if (!cJSON_IsNull(e",
                                                                                    child_level.toString(),
                                                                                    "))",
                                                                                ],
                                                                                () => {
                                                                                    add(
                                                                                        property.type,
                                                                                        cJSON,
                                                                                        level,
                                                                                        child_level,
                                                                                    );
                                                                                },
                                                                            );
                                                                            this.emitBlock(
                                                                                [
                                                                                    "else",
                                                                                ],
                                                                                () => {
                                                                                    this.emitLine(
                                                                                        "list_add_tail(x",
                                                                                        child_level.toString(),
                                                                                        ", (void *)0xDEADBEEF, sizeof(void *));",
                                                                                    );
                                                                                },
                                                                            );
                                                                        } else {
                                                                            add(
                                                                                property.type,
                                                                                cJSON,
                                                                                level,
                                                                                child_level,
                                                                            );
                                                                        }
                                                                    },
                                                                );
                                                                this.emitLine(
                                                                    "x",
                                                                    level > 0
                                                                        ? level.toString()
                                                                        : "",
                                                                    "->",
                                                                    name,
                                                                    " = x",
                                                                    child_level.toString(),
                                                                    ";",
                                                                );
                                                            },
                                                        );
                                                    } else if (
                                                        cJSON.cjsonType ===
                                                            "cJSON_Map" &&
                                                        cJSON.items !==
                                                            undefined
                                                    ) {
                                                        const child_level =
                                                            level + 1;
                                                        const items =
                                                            cJSON.items;
                                                        const element = `e${child_level}`;
                                                        const nullable =
                                                            items.isNullable
                                                                ? `!cJSON_IsNull(${element}) && `
                                                                : "";
                                                        this.emitLine(
                                                            cJSON.cType,
                                                            " * x",
                                                            child_level.toString(),
                                                            " = hashtable_create(",
                                                            this.hashtableSize,
                                                            ", false);",
                                                        );
                                                        this.emitBlock(
                                                            [
                                                                "if (NULL != x",
                                                                child_level.toString(),
                                                                ")",
                                                            ],
                                                            () => {
                                                                this.emitLine(
                                                                    "cJSON * e",
                                                                    child_level.toString(),
                                                                    " = NULL;",
                                                                );
                                                                this.emitLine(
                                                                    "cJSON * j",
                                                                    child_level.toString(),
                                                                    " = cJSON_GetObjectItemCaseSensitive(j",
                                                                    level > 0
                                                                        ? level.toString()
                                                                        : "",
                                                                    ', "',
                                                                    jsonName,
                                                                    '");',
                                                                );
                                                                this.emitBlock(
                                                                    [
                                                                        "cJSON_ArrayForEach(e",
                                                                        child_level.toString(),
                                                                        ", j",
                                                                        child_level.toString(),
                                                                        ")",
                                                                    ],
                                                                    () => {
                                                                        if (
                                                                            items.isType !==
                                                                            ""
                                                                        ) {
                                                                            this.emitLine(
                                                                                `if (${nullable}!${this.sourcelikeToString(items.isType)}(${element})) { cJSON_Delete${this.sourcelikeToString(className)}(x); return NULL; }`,
                                                                            );
                                                                        }
                                                                        const add =
                                                                            (
                                                                                type: Type,
                                                                                cJSON: TypeCJSON,
                                                                                level: number,
                                                                                child_level: number,
                                                                            ) => {
                                                                                if (
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                    "cJSON_Array"
                                                                                ) {
                                                                                    if (
                                                                                        type instanceof
                                                                                        MapType
                                                                                    ) {
                                                                                        const child_level2 =
                                                                                            child_level +
                                                                                            1;
                                                                                        recur(
                                                                                            type.values,
                                                                                            child_level,
                                                                                        );
                                                                                        this.emitLine(
                                                                                            "hashtable_add(x",
                                                                                            child_level.toString(),
                                                                                            ", e",
                                                                                            child_level.toString(),
                                                                                            "->string, x",
                                                                                            child_level2.toString(),
                                                                                            ", sizeof(",
                                                                                            cJSON
                                                                                                .items
                                                                                                ?.cType,
                                                                                            " *));",
                                                                                        );
                                                                                    } else {
                                                                                        panic(
                                                                                            "Invalid type",
                                                                                        );
                                                                                    }
                                                                                } else if (
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                    "cJSON_Map"
                                                                                ) {
                                                                                    this.emitParseNestedCollection(
                                                                                        property.type,
                                                                                        [
                                                                                            "e",
                                                                                            child_level.toString(),
                                                                                        ],
                                                                                        (
                                                                                            nested,
                                                                                        ) => {
                                                                                            this.emitAddToCollection(
                                                                                                property.type,
                                                                                                [
                                                                                                    "x",
                                                                                                    child_level.toString(),
                                                                                                ],
                                                                                                [
                                                                                                    "e",
                                                                                                    child_level.toString(),
                                                                                                ],
                                                                                                nested,
                                                                                            );
                                                                                        },
                                                                                    );
                                                                                } else if (
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_Invalid" ||
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_NULL"
                                                                                ) {
                                                                                    this.emitLine(
                                                                                        "hashtable_add(x",
                                                                                        child_level.toString(),
                                                                                        ", e",
                                                                                        child_level.toString(),
                                                                                        "->string, (",
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.cType,
                                                                                        " *)0xDEADBEEF, sizeof(",
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.cType,
                                                                                        " *));",
                                                                                    );
                                                                                } else if (
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                    "cJSON_String"
                                                                                ) {
                                                                                    this.emitLine(
                                                                                        "hashtable_add(x",
                                                                                        child_level.toString(),
                                                                                        ", e",
                                                                                        child_level.toString(),
                                                                                        "->string, strdup(",
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.getValue,
                                                                                        "(e",
                                                                                        child_level.toString(),
                                                                                        ")), sizeof(",
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.cType,
                                                                                        " *));",
                                                                                    );
                                                                                } else if (
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_Object" ||
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_Union"
                                                                                ) {
                                                                                    this.emitMultiline(
                                                                                        `${this.sourcelikeToString(cJSON.items?.cType ?? "")} * validated = ${this.sourcelikeToString(cJSON.items?.getValue ?? "")}(${element});
if (NULL == validated) {
    x${level > 0 ? level.toString() : ""}->${this.sourcelikeToString(name)} = x${child_level};
    cJSON_Delete${this.sourcelikeToString(className)}(x);
    return NULL;
}
${this.sourcelikeToString(cJSON.items?.deleteType ?? "")}(validated);`,
                                                                                    );
                                                                                    this.emitLine(
                                                                                        "hashtable_add(x",
                                                                                        child_level.toString(),
                                                                                        ", e",
                                                                                        child_level.toString(),
                                                                                        "->string, ",
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.getValue,
                                                                                        "(e",
                                                                                        child_level.toString(),
                                                                                        "), sizeof(",
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.cType,
                                                                                        " *));",
                                                                                    );
                                                                                } else {
                                                                                    this.emitLine(
                                                                                        // @ts-expect-error awaiting refactor
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.cType,
                                                                                        " * tmp",
                                                                                        level >
                                                                                            0
                                                                                            ? level.toString()
                                                                                            : "",
                                                                                        " = cJSON_malloc(sizeof(",
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.cType,
                                                                                        "));",
                                                                                    );
                                                                                    this.emitBlock(
                                                                                        [
                                                                                            "if (NULL != tmp",
                                                                                            level >
                                                                                            0
                                                                                                ? level.toString()
                                                                                                : "",
                                                                                            ")",
                                                                                        ],
                                                                                        () => {
                                                                                            this.emitLine(
                                                                                                "* tmp",
                                                                                                level >
                                                                                                    0
                                                                                                    ? level.toString()
                                                                                                    : "",
                                                                                                " = ",
                                                                                                // @ts-expect-error awaiting refactor
                                                                                                cJSON
                                                                                                    .items
                                                                                                    ?.getValue,
                                                                                                "(e",
                                                                                                child_level.toString(),
                                                                                                ");",
                                                                                            );
                                                                                            this.emitLine(
                                                                                                "hashtable_add(x",
                                                                                                child_level.toString(),
                                                                                                ", e",
                                                                                                child_level.toString(),
                                                                                                "->string, tmp",
                                                                                                level >
                                                                                                    0
                                                                                                    ? level.toString()
                                                                                                    : "",
                                                                                                ", sizeof(",
                                                                                                // @ts-expect-error awaiting refactor
                                                                                                cJSON
                                                                                                    .items
                                                                                                    ?.cType,
                                                                                                " *));",
                                                                                            );
                                                                                        },
                                                                                    );
                                                                                }
                                                                            };

                                                                        if (
                                                                            cJSON
                                                                                .items
                                                                                ?.isNullable
                                                                        ) {
                                                                            this.emitBlock(
                                                                                [
                                                                                    "if (!cJSON_IsNull(e",
                                                                                    child_level.toString(),
                                                                                    "))",
                                                                                ],
                                                                                () => {
                                                                                    add(
                                                                                        property.type,
                                                                                        cJSON,
                                                                                        level,
                                                                                        child_level,
                                                                                    );
                                                                                },
                                                                            );
                                                                            this.emitBlock(
                                                                                [
                                                                                    "else",
                                                                                ],
                                                                                () => {
                                                                                    this.emitLine(
                                                                                        "hashtable_add(x",
                                                                                        child_level.toString(),
                                                                                        ", e",
                                                                                        child_level.toString(),
                                                                                        "->string, (void *)0xDEADBEEF, sizeof(void *));",
                                                                                    );
                                                                                },
                                                                            );
                                                                        } else {
                                                                            add(
                                                                                property.type,
                                                                                cJSON,
                                                                                level,
                                                                                child_level,
                                                                            );
                                                                        }
                                                                    },
                                                                );
                                                                this.emitLine(
                                                                    "x",
                                                                    level > 0
                                                                        ? level.toString()
                                                                        : "",
                                                                    "->",
                                                                    name,
                                                                    " = x",
                                                                    child_level.toString(),
                                                                    ";",
                                                                );
                                                            },
                                                        );
                                                    } else if (
                                                        cJSON.cjsonType ===
                                                            "cJSON_Invalid" ||
                                                        cJSON.cjsonType ===
                                                            "cJSON_NULL"
                                                    ) {
                                                        this.emitLine(
                                                            "x",
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            "->",
                                                            name,
                                                            " = (",
                                                            cJSON.cType,
                                                            " *)0xDEADBEEF;",
                                                        );
                                                    } else if (
                                                        cJSON.cjsonType ===
                                                        "cJSON_String"
                                                    ) {
                                                        this.emitLine(
                                                            "x",
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            "->",
                                                            name,
                                                            " = strdup(",
                                                            cJSON.getValue,
                                                            "(cJSON_GetObjectItemCaseSensitive(j",
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            ', "',
                                                            jsonName,
                                                            '")));',
                                                        );
                                                    } else if (
                                                        cJSON.cjsonType ===
                                                            "cJSON_Object" ||
                                                        cJSON.cjsonType ===
                                                            "cJSON_Union"
                                                    ) {
                                                        this.emitLine(
                                                            "x",
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            "->",
                                                            name,
                                                            " = ",
                                                            cJSON.getValue,
                                                            "(cJSON_GetObjectItemCaseSensitive(j",
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            ', "',
                                                            jsonName,
                                                            '"));',
                                                        );
                                                        this.emitLine(
                                                            `if (NULL == x${level > 0 ? level.toString() : ""}->${this.sourcelikeToString(name)}) { cJSON_Delete${this.sourcelikeToString(className)}(x); return NULL; }`,
                                                        );
                                                    } else if (
                                                        property.isOptional ||
                                                        cJSON.isNullable
                                                    ) {
                                                        this.emitBlock(
                                                            [
                                                                "if (NULL != (x",
                                                                level > 0
                                                                    ? level.toString()
                                                                    : "",
                                                                "->",
                                                                name,
                                                                " = cJSON_malloc(sizeof(",
                                                                cJSON.cType,
                                                                "))))",
                                                            ],
                                                            () => {
                                                                this.emitLine(
                                                                    "*x",
                                                                    level > 0
                                                                        ? level.toString()
                                                                        : "",
                                                                    "->",
                                                                    name,
                                                                    " = ",
                                                                    cJSON.getValue,
                                                                    "(cJSON_GetObjectItemCaseSensitive(j",
                                                                    level > 0
                                                                        ? level.toString()
                                                                        : "",
                                                                    ', "',
                                                                    jsonName,
                                                                    '"));',
                                                                );
                                                            },
                                                        );
                                                    } else {
                                                        this.emitLine(
                                                            "x",
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            "->",
                                                            name,
                                                            " = ",
                                                            cJSON.getValue,
                                                            "(cJSON_GetObjectItemCaseSensitive(j",
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            ', "',
                                                            jsonName,
                                                            '"));',
                                                        );
                                                    }
                                                },
                                            );
                                            if (
                                                !property.isOptional &&
                                                !cJSON.isNullable
                                            ) {
                                                if (
                                                    cJSON.cjsonType ===
                                                    "cJSON_Array"
                                                ) {
                                                    this.emitBlock(
                                                        ["else"],
                                                        () => {
                                                            this.emitLine(
                                                                "x",
                                                                level > 0
                                                                    ? level.toString()
                                                                    : "",
                                                                "->",
                                                                name,
                                                                " = list_create(false, NULL);",
                                                            );
                                                        },
                                                    );
                                                } else if (
                                                    cJSON.cjsonType ===
                                                    "cJSON_Map"
                                                ) {
                                                    this.emitBlock(
                                                        ["else"],
                                                        () => {
                                                            this.emitLine(
                                                                "x",
                                                                level > 0
                                                                    ? level.toString()
                                                                    : "",
                                                                "->",
                                                                name,
                                                                " = hashtable_create(",
                                                                this
                                                                    .hashtableSize,
                                                                ", false);",
                                                            );
                                                        },
                                                    );
                                                } else if (
                                                    cJSON.cjsonType ===
                                                        "cJSON_Invalid" ||
                                                    cJSON.cjsonType ===
                                                        "cJSON_NULL"
                                                ) {
                                                    this.emitBlock(
                                                        ["else"],
                                                        () => {
                                                            this.emitLine(
                                                                "x",
                                                                level > 0
                                                                    ? level.toString()
                                                                    : "",
                                                                "->",
                                                                name,
                                                                " = (",
                                                                cJSON.cType,
                                                                " *)0xDEADBEEF;",
                                                            );
                                                        },
                                                    );
                                                } else if (
                                                    cJSON.cjsonType ===
                                                    "cJSON_String"
                                                ) {
                                                    this.emitBlock(
                                                        ["else"],
                                                        () => {
                                                            this.emitBlock(
                                                                [
                                                                    "if (NULL != (x",
                                                                    level > 0
                                                                        ? level.toString()
                                                                        : "",
                                                                    "->",
                                                                    name,
                                                                    " = cJSON_malloc(sizeof(",
                                                                    cJSON.cType,
                                                                    "))))",
                                                                ],
                                                                () => {
                                                                    this.emitLine(
                                                                        "x",
                                                                        level >
                                                                            0
                                                                            ? level.toString()
                                                                            : "",
                                                                        "->",
                                                                        name,
                                                                        "[0] = '\\0';",
                                                                    );
                                                                },
                                                            );
                                                        },
                                                    );
                                                } else {
                                                    /* Nothing to do */
                                                }
                                            }
                                        },
                                    );
                                }
                            };

                            recur(classType, 0);
                        },
                    );
                });
                this.emitLine("return x;");
            },
        );
        this.ensureBlankLine();

        /* Create className to cJSON generator function */
        this.emitBlock(
            [
                "cJSON * cJSON_Create",
                className,
                "(",
                this.withConst(["struct ", className]),
                " * x)",
            ],
            () => {
                this.emitLine("cJSON * j = NULL;");
                this.emitBlock(["if (NULL != x)"], () => {
                    this.emitBlock(
                        ["if (NULL != (j = cJSON_CreateObject()))"],
                        () => {
                            const recur = (type: Type, level: number) => {
                                if (type instanceof ArrayType) {
                                    const child_level = level + 1;
                                    const cJSON = this.quicktypeTypeToCJSON(
                                        type.items,
                                        false,
                                    );
                                    this.emitLine(
                                        "cJSON * j",
                                        child_level.toString(),
                                        " = cJSON_CreateArray();",
                                    );
                                    this.emitBlock(
                                        [
                                            "if (NULL != j",
                                            child_level.toString(),
                                            ")",
                                        ],
                                        () => {
                                            this.emitLine(
                                                cJSON.cType,
                                                " * x",
                                                child_level.toString(),
                                                " = list_get_head(x",
                                                level.toString(),
                                                ");",
                                            );
                                            this.emitBlock(
                                                [
                                                    "while (NULL != x",
                                                    child_level.toString(),
                                                    ")",
                                                ],
                                                () => {
                                                    if (
                                                        cJSON.cjsonType ===
                                                        "cJSON_Array"
                                                    ) {
                                                        const child_level2 =
                                                            child_level + 1;
                                                        recur(
                                                            type.items,
                                                            child_level,
                                                        );
                                                        this.emitLine(
                                                            "cJSON_AddItemToArray(j",
                                                            child_level.toString(),
                                                            ", j",
                                                            child_level2.toString(),
                                                            ");",
                                                        );
                                                    } else if (
                                                        cJSON.cjsonType ===
                                                        "cJSON_Map"
                                                    ) {
                                                        this.emitCreateNestedCollection(
                                                            type,
                                                            [
                                                                "x",
                                                                child_level.toString(),
                                                            ],
                                                            (nested) => {
                                                                this.emitLine(
                                                                    "cJSON_AddItemToArray(",
                                                                    [
                                                                        "j",
                                                                        child_level.toString(),
                                                                    ],
                                                                    ", ",
                                                                    nested,
                                                                    ");",
                                                                );
                                                            },
                                                        );
                                                    } else if (
                                                        cJSON.cjsonType ===
                                                        "cJSON_Invalid"
                                                    ) {
                                                        /* Nothing to do */
                                                    } else if (
                                                        cJSON.cjsonType ===
                                                        "cJSON_NULL"
                                                    ) {
                                                        this.emitLine(
                                                            "cJSON_AddItemToArray(j",
                                                            child_level.toString(),
                                                            ", ",
                                                            cJSON.createObject,
                                                            "());",
                                                        );
                                                    } else if (
                                                        cJSON.cjsonType ===
                                                            "cJSON_String" ||
                                                        cJSON.cjsonType ===
                                                            "cJSON_Object" ||
                                                        cJSON.cjsonType ===
                                                            "cJSON_Union"
                                                    ) {
                                                        this.emitLine(
                                                            "cJSON_AddItemToArray(j",
                                                            child_level.toString(),
                                                            ", ",
                                                            cJSON.createObject,
                                                            "(x",
                                                            child_level.toString(),
                                                            "));",
                                                        );
                                                    } else {
                                                        this.emitLine(
                                                            "cJSON_AddItemToArray(j",
                                                            child_level.toString(),
                                                            ", ",
                                                            cJSON.createObject,
                                                            "(*x",
                                                            child_level.toString(),
                                                            "));",
                                                        );
                                                    }

                                                    this.emitLine(
                                                        "x",
                                                        child_level.toString(),
                                                        " = list_get_next(x",
                                                        level.toString(),
                                                        ");",
                                                    );
                                                },
                                            );
                                        },
                                    );
                                } else if (type instanceof ClassType) {
                                    this.forEachClassProperty(
                                        type,
                                        "none",
                                        (name, jsonName, property) => {
                                            jsonName = cStringEscape(jsonName);
                                            const cJSON =
                                                this.quicktypeTypeToCJSON(
                                                    property.type,
                                                    property.isOptional,
                                                );
                                            if (
                                                cJSON.cjsonType ===
                                                    "cJSON_Array" &&
                                                cJSON.items !== undefined
                                            ) {
                                                const child_level = level + 1;
                                                this.emitBlock(
                                                    [
                                                        "if (NULL != x",
                                                        level > 0
                                                            ? level.toString()
                                                            : "",
                                                        "->",
                                                        name,
                                                        ")",
                                                    ],
                                                    () => {
                                                        this.emitLine(
                                                            "cJSON * j",
                                                            child_level.toString(),
                                                            " = cJSON_AddArrayToObject(j",
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            ', "',
                                                            jsonName,
                                                            '");',
                                                        );
                                                        this.emitBlock(
                                                            [
                                                                "if (NULL != j",
                                                                child_level.toString(),
                                                                ")",
                                                            ],
                                                            () => {
                                                                this.emitLine(
                                                                    // @ts-expect-error awaiting refactor
                                                                    cJSON.items
                                                                        ?.cType,
                                                                    " * x",
                                                                    child_level.toString(),
                                                                    " = list_get_head(x",
                                                                    level > 0
                                                                        ? level.toString()
                                                                        : "",
                                                                    "->",
                                                                    name,
                                                                    ");",
                                                                );
                                                                this.emitBlock(
                                                                    [
                                                                        "while (NULL != x",
                                                                        child_level.toString(),
                                                                        ")",
                                                                    ],
                                                                    () => {
                                                                        const add =
                                                                            (
                                                                                type: Type,
                                                                                cJSON: TypeCJSON,
                                                                                child_level: number,
                                                                            ) => {
                                                                                if (
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_Array" &&
                                                                                    !this.hasNullableArrayItem(
                                                                                        cJSON.items,
                                                                                    )
                                                                                ) {
                                                                                    if (
                                                                                        type instanceof
                                                                                        ArrayType
                                                                                    ) {
                                                                                        const child_level2 =
                                                                                            child_level +
                                                                                            1;
                                                                                        recur(
                                                                                            type.items,
                                                                                            child_level,
                                                                                        );
                                                                                        this.emitLine(
                                                                                            "cJSON_AddItemToArray(j",
                                                                                            child_level.toString(),
                                                                                            ", j",
                                                                                            child_level2.toString(),
                                                                                            ");",
                                                                                        );
                                                                                    } else {
                                                                                        panic(
                                                                                            "Invalid type",
                                                                                        );
                                                                                    }
                                                                                } else if (
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_Map" ||
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_Array"
                                                                                ) {
                                                                                    this.emitCreateNestedCollection(
                                                                                        property.type,
                                                                                        [
                                                                                            "x",
                                                                                            child_level.toString(),
                                                                                        ],
                                                                                        (
                                                                                            nested,
                                                                                        ) => {
                                                                                            this.emitLine(
                                                                                                "cJSON_AddItemToArray(",
                                                                                                [
                                                                                                    "j",
                                                                                                    child_level.toString(),
                                                                                                ],
                                                                                                ", ",
                                                                                                nested,
                                                                                                ");",
                                                                                            );
                                                                                        },
                                                                                    );
                                                                                } else if (
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                    "cJSON_Invalid"
                                                                                ) {
                                                                                    /* Nothing to do */
                                                                                } else if (
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                    "cJSON_NULL"
                                                                                ) {
                                                                                    this.emitLine(
                                                                                        "cJSON_AddItemToArray(j",
                                                                                        child_level.toString(),
                                                                                        ", ",
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.createObject,
                                                                                        "());",
                                                                                    );
                                                                                } else if (
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_String" ||
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_Object" ||
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cjsonType ===
                                                                                        "cJSON_Union"
                                                                                ) {
                                                                                    this.emitLine(
                                                                                        "cJSON_AddItemToArray(j",
                                                                                        child_level.toString(),
                                                                                        ", ",
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.createObject,
                                                                                        "(x",
                                                                                        child_level.toString(),
                                                                                        "));",
                                                                                    );
                                                                                } else {
                                                                                    this.emitLine(
                                                                                        "cJSON_AddItemToArray(j",
                                                                                        child_level.toString(),
                                                                                        ", ",
                                                                                        // @ts-expect-error awaiting refactor
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.createObject,
                                                                                        "(*x",
                                                                                        child_level.toString(),
                                                                                        "));",
                                                                                    );
                                                                                }
                                                                            };

                                                                        if (
                                                                            cJSON
                                                                                .items
                                                                                ?.isNullable
                                                                        ) {
                                                                            this.emitBlock(
                                                                                [
                                                                                    "if ((void *)0xDEADBEEF != x",
                                                                                    child_level.toString(),
                                                                                    ")",
                                                                                ],
                                                                                () => {
                                                                                    add(
                                                                                        property.type,
                                                                                        cJSON,
                                                                                        child_level,
                                                                                    );
                                                                                },
                                                                            );
                                                                            this.emitBlock(
                                                                                [
                                                                                    "else",
                                                                                ],
                                                                                () => {
                                                                                    this.emitLine(
                                                                                        "cJSON_AddItemToArray(j",
                                                                                        child_level.toString(),
                                                                                        ", cJSON_CreateNull());",
                                                                                    );
                                                                                },
                                                                            );
                                                                        } else {
                                                                            add(
                                                                                property.type,
                                                                                cJSON,
                                                                                child_level,
                                                                            );
                                                                        }

                                                                        this.emitLine(
                                                                            "x",
                                                                            child_level.toString(),
                                                                            " = list_get_next(x",
                                                                            level >
                                                                                0
                                                                                ? level.toString()
                                                                                : "",
                                                                            "->",
                                                                            name,
                                                                            ");",
                                                                        );
                                                                    },
                                                                );
                                                            },
                                                        );
                                                    },
                                                );
                                            } else if (
                                                cJSON.cjsonType ===
                                                    "cJSON_Map" &&
                                                cJSON.items !== undefined
                                            ) {
                                                const child_level = level + 1;
                                                this.emitBlock(
                                                    [
                                                        "if (NULL != x",
                                                        level > 0
                                                            ? level.toString()
                                                            : "",
                                                        "->",
                                                        name,
                                                        ")",
                                                    ],
                                                    () => {
                                                        this.emitLine(
                                                            "cJSON * j",
                                                            child_level.toString(),
                                                            " = ",
                                                            cJSON.createObject,
                                                            "();",
                                                        );
                                                        this.emitBlock(
                                                            [
                                                                "if (NULL != j",
                                                                child_level.toString(),
                                                                ")",
                                                            ],
                                                            () => {
                                                                this.emitLine(
                                                                    "char **keys",
                                                                    child_level.toString(),
                                                                    " = NULL;",
                                                                );
                                                                this.emitLine(
                                                                    "size_t count",
                                                                    child_level.toString(),
                                                                    " = hashtable_get_keys(x",
                                                                    level > 0
                                                                        ? level.toString()
                                                                        : "",
                                                                    "->",
                                                                    name,
                                                                    ", &keys",
                                                                    child_level.toString(),
                                                                    ");",
                                                                );
                                                                this.emitBlock(
                                                                    [
                                                                        "if (NULL != keys",
                                                                        child_level.toString(),
                                                                        ")",
                                                                    ],
                                                                    () => {
                                                                        this.emitBlock(
                                                                            [
                                                                                "for (size_t index",
                                                                                child_level.toString(),
                                                                                " = 0; index",
                                                                                child_level.toString(),
                                                                                " < count",
                                                                                child_level.toString(),
                                                                                "; index",
                                                                                child_level.toString(),
                                                                                "++)",
                                                                            ],
                                                                            () => {
                                                                                this.emitLine(
                                                                                    // @ts-expect-error awaiting refactor
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.cType,
                                                                                    " *x",
                                                                                    child_level.toString(),
                                                                                    " = hashtable_lookup(x",
                                                                                    level >
                                                                                        0
                                                                                        ? level.toString()
                                                                                        : "",
                                                                                    "->",
                                                                                    name,
                                                                                    ", keys",
                                                                                    child_level.toString(),
                                                                                    "[index",
                                                                                    child_level.toString(),
                                                                                    "]);",
                                                                                );
                                                                                const add =
                                                                                    (
                                                                                        type: Type,
                                                                                        cJSON: TypeCJSON,
                                                                                        child_level: number,
                                                                                    ) => {
                                                                                        if (
                                                                                            cJSON
                                                                                                .items
                                                                                                ?.cjsonType ===
                                                                                            "cJSON_Array"
                                                                                        ) {
                                                                                            if (
                                                                                                type instanceof
                                                                                                MapType
                                                                                            ) {
                                                                                                const child_level2 =
                                                                                                    child_level +
                                                                                                    1;
                                                                                                recur(
                                                                                                    type.values,
                                                                                                    child_level,
                                                                                                );
                                                                                                this.emitLine(
                                                                                                    cJSON.addToObject,
                                                                                                    "(j",
                                                                                                    child_level.toString(),
                                                                                                    ", keys",
                                                                                                    child_level.toString(),
                                                                                                    "[index",
                                                                                                    child_level.toString(),
                                                                                                    "], j",
                                                                                                    child_level2.toString(),
                                                                                                    ");",
                                                                                                );
                                                                                            } else {
                                                                                                panic(
                                                                                                    "Invalid type",
                                                                                                );
                                                                                            }
                                                                                        } else if (
                                                                                            cJSON
                                                                                                .items
                                                                                                ?.cjsonType ===
                                                                                            "cJSON_Map"
                                                                                        ) {
                                                                                            this.emitCreateNestedCollection(
                                                                                                property.type,
                                                                                                [
                                                                                                    "x",
                                                                                                    child_level.toString(),
                                                                                                ],
                                                                                                (
                                                                                                    nested,
                                                                                                ) => {
                                                                                                    this.emitLine(
                                                                                                        "cJSON_AddItemToObject(",
                                                                                                        [
                                                                                                            "j",
                                                                                                            child_level.toString(),
                                                                                                        ],
                                                                                                        ", ",
                                                                                                        [
                                                                                                            "keys",
                                                                                                            child_level.toString(),
                                                                                                            "[index",
                                                                                                            child_level.toString(),
                                                                                                            "]",
                                                                                                        ],
                                                                                                        ", ",
                                                                                                        nested,
                                                                                                        ");",
                                                                                                    );
                                                                                                },
                                                                                            );
                                                                                        } else if (
                                                                                            cJSON
                                                                                                .items
                                                                                                ?.cjsonType ===
                                                                                            "cJSON_Invalid"
                                                                                        ) {
                                                                                            /* Nothing to do */
                                                                                        } else if (
                                                                                            cJSON
                                                                                                .items
                                                                                                ?.cjsonType ===
                                                                                            "cJSON_NULL"
                                                                                        ) {
                                                                                            this.emitLine(
                                                                                                cJSON.addToObject,
                                                                                                "(j",
                                                                                                child_level.toString(),
                                                                                                ", keys",
                                                                                                child_level.toString(),
                                                                                                "[index",
                                                                                                child_level.toString(),
                                                                                                "], ",
                                                                                                cJSON
                                                                                                    .items
                                                                                                    ?.createObject,
                                                                                                "());",
                                                                                            );
                                                                                        } else if (
                                                                                            cJSON
                                                                                                .items
                                                                                                ?.cjsonType ===
                                                                                                "cJSON_String" ||
                                                                                            cJSON
                                                                                                .items
                                                                                                ?.cjsonType ===
                                                                                                "cJSON_Object" ||
                                                                                            cJSON
                                                                                                .items
                                                                                                ?.cjsonType ===
                                                                                                "cJSON_Union"
                                                                                        ) {
                                                                                            this.emitLine(
                                                                                                cJSON.addToObject,
                                                                                                "(j",
                                                                                                child_level.toString(),
                                                                                                ", keys",
                                                                                                child_level.toString(),
                                                                                                "[index",
                                                                                                child_level.toString(),
                                                                                                "], ",
                                                                                                cJSON
                                                                                                    .items
                                                                                                    ?.createObject,
                                                                                                "(x",
                                                                                                child_level.toString(),
                                                                                                "));",
                                                                                            );
                                                                                        } else {
                                                                                            this.emitLine(
                                                                                                cJSON.addToObject,
                                                                                                "(j",
                                                                                                child_level.toString(),
                                                                                                ", keys",
                                                                                                child_level.toString(),
                                                                                                "[index",
                                                                                                child_level.toString(),
                                                                                                "], ",
                                                                                                // @ts-expect-error awaiting refactor
                                                                                                cJSON
                                                                                                    .items
                                                                                                    ?.createObject,
                                                                                                "(*x",
                                                                                                child_level.toString(),
                                                                                                "));",
                                                                                            );
                                                                                        }
                                                                                    };

                                                                                if (
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.isNullable
                                                                                ) {
                                                                                    this.emitBlock(
                                                                                        [
                                                                                            "if ((void *)0xDEADBEEF != x",
                                                                                            child_level.toString(),
                                                                                            ")",
                                                                                        ],
                                                                                        () => {
                                                                                            add(
                                                                                                property.type,
                                                                                                cJSON,
                                                                                                child_level,
                                                                                            );
                                                                                        },
                                                                                    );
                                                                                    this.emitBlock(
                                                                                        [
                                                                                            "else",
                                                                                        ],
                                                                                        () => {
                                                                                            this.emitLine(
                                                                                                cJSON.addToObject,
                                                                                                "(j",
                                                                                                child_level.toString(),
                                                                                                ", keys",
                                                                                                child_level.toString(),
                                                                                                "[index",
                                                                                                child_level.toString(),
                                                                                                "], cJSON_CreateNull());",
                                                                                            );
                                                                                        },
                                                                                    );
                                                                                } else {
                                                                                    add(
                                                                                        property.type,
                                                                                        cJSON,
                                                                                        child_level,
                                                                                    );
                                                                                }
                                                                            },
                                                                        );
                                                                        this.emitLine(
                                                                            "cJSON_free(keys",
                                                                            child_level.toString(),
                                                                            ");",
                                                                        );
                                                                    },
                                                                );
                                                                this.emitLine(
                                                                    cJSON.addToObject,
                                                                    "(j",
                                                                    level > 0
                                                                        ? level.toString()
                                                                        : "",
                                                                    ', "',
                                                                    jsonName,
                                                                    '", j',
                                                                    child_level.toString(),
                                                                    ");",
                                                                );
                                                            },
                                                        );
                                                    },
                                                );
                                            } else if (
                                                cJSON.cjsonType ===
                                                "cJSON_Invalid"
                                            ) {
                                                /* Nothing to do */
                                            } else if (
                                                cJSON.cjsonType === "cJSON_NULL"
                                            ) {
                                                if (property.isOptional) {
                                                    this.emitBlock(
                                                        [
                                                            "if (NULL != x",
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            "->",
                                                            name,
                                                            ")",
                                                        ],
                                                        () => {
                                                            this.emitLine(
                                                                cJSON.addToObject,
                                                                "(j",
                                                                level > 0
                                                                    ? level.toString()
                                                                    : "",
                                                                ', "',
                                                                jsonName,
                                                                '");',
                                                            );
                                                        },
                                                    );
                                                } else {
                                                    this.emitLine(
                                                        cJSON.addToObject,
                                                        "(j",
                                                        level > 0
                                                            ? level.toString()
                                                            : "",
                                                        ', "',
                                                        jsonName,
                                                        '");',
                                                    );
                                                }
                                            } else if (
                                                cJSON.cjsonType ===
                                                "cJSON_String"
                                            ) {
                                                this.emitBlock(
                                                    [
                                                        "if (NULL != x",
                                                        level > 0
                                                            ? level.toString()
                                                            : "",
                                                        "->",
                                                        name,
                                                        ")",
                                                    ],
                                                    () => {
                                                        this.emitLine(
                                                            cJSON.addToObject,
                                                            "(j",
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            ', "',
                                                            jsonName,
                                                            '", x',
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            "->",
                                                            name,
                                                            ");",
                                                        );
                                                    },
                                                );
                                                if (
                                                    !property.isOptional &&
                                                    !cJSON.isNullable
                                                ) {
                                                    this.emitBlock(
                                                        ["else"],
                                                        () => {
                                                            this.emitLine(
                                                                cJSON.addToObject,
                                                                "(j",
                                                                level > 0
                                                                    ? level.toString()
                                                                    : "",
                                                                ', "',
                                                                jsonName,
                                                                '", "");',
                                                            );
                                                        },
                                                    );
                                                }
                                            } else if (
                                                cJSON.cjsonType ===
                                                    "cJSON_Object" ||
                                                cJSON.cjsonType ===
                                                    "cJSON_Union"
                                            ) {
                                                if (
                                                    property.isOptional ||
                                                    cJSON.isNullable
                                                ) {
                                                    this.emitBlock(
                                                        [
                                                            "if (NULL != x",
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            "->",
                                                            name,
                                                            ")",
                                                        ],
                                                        () => {
                                                            this.emitLine(
                                                                cJSON.addToObject,
                                                                "(j",
                                                                level > 0
                                                                    ? level.toString()
                                                                    : "",
                                                                ', "',
                                                                jsonName,
                                                                '", ',
                                                                cJSON.createObject,
                                                                "(x",
                                                                level > 0
                                                                    ? level.toString()
                                                                    : "",
                                                                "->",
                                                                name,
                                                                "));",
                                                            );
                                                        },
                                                    );
                                                } else {
                                                    this.emitLine(
                                                        cJSON.addToObject,
                                                        "(j",
                                                        level > 0
                                                            ? level.toString()
                                                            : "",
                                                        ', "',
                                                        jsonName,
                                                        '", ',
                                                        cJSON.createObject,
                                                        "(x",
                                                        level > 0
                                                            ? level.toString()
                                                            : "",
                                                        "->",
                                                        name,
                                                        "));",
                                                    );
                                                }
                                            } else if (
                                                cJSON.cjsonType === "cJSON_Enum"
                                            ) {
                                                if (
                                                    property.isOptional ||
                                                    cJSON.isNullable
                                                ) {
                                                    this.emitBlock(
                                                        [
                                                            "if (NULL != x",
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            "->",
                                                            name,
                                                            ")",
                                                        ],
                                                        () => {
                                                            this.emitLine(
                                                                cJSON.addToObject,
                                                                "(j",
                                                                level > 0
                                                                    ? level.toString()
                                                                    : "",
                                                                ', "',
                                                                jsonName,
                                                                '", ',
                                                                cJSON.createObject,
                                                                "(*x",
                                                                level > 0
                                                                    ? level.toString()
                                                                    : "",
                                                                "->",
                                                                name,
                                                                "));",
                                                            );
                                                        },
                                                    );
                                                } else {
                                                    this.emitLine(
                                                        cJSON.addToObject,
                                                        "(j",
                                                        level > 0
                                                            ? level.toString()
                                                            : "",
                                                        ', "',
                                                        jsonName,
                                                        '", ',
                                                        cJSON.createObject,
                                                        "(x",
                                                        level > 0
                                                            ? level.toString()
                                                            : "",
                                                        "->",
                                                        name,
                                                        "));",
                                                    );
                                                }
                                            } else if (
                                                property.isOptional ||
                                                cJSON.isNullable
                                            ) {
                                                this.emitBlock(
                                                    [
                                                        "if (NULL != x",
                                                        level > 0
                                                            ? level.toString()
                                                            : "",
                                                        "->",
                                                        name,
                                                        ")",
                                                    ],
                                                    () => {
                                                        this.emitLine(
                                                            cJSON.addToObject,
                                                            "(j",
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            ', "',
                                                            jsonName,
                                                            '", *x',
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            "->",
                                                            name,
                                                            ");",
                                                        );
                                                    },
                                                );
                                            } else {
                                                this.emitLine(
                                                    cJSON.addToObject,
                                                    "(j",
                                                    level > 0
                                                        ? level.toString()
                                                        : "",
                                                    ', "',
                                                    jsonName,
                                                    '", x',
                                                    level > 0
                                                        ? level.toString()
                                                        : "",
                                                    "->",
                                                    name,
                                                    ");",
                                                );
                                            }

                                            if (cJSON.isNullable) {
                                                this.emitBlock(["else"], () => {
                                                    this.emitLine(
                                                        "cJSON_AddNullToObject(j",
                                                        level > 0
                                                            ? level.toString()
                                                            : "",
                                                        ', "',
                                                        jsonName,
                                                        '");',
                                                    );
                                                });
                                            }
                                        },
                                    );
                                }
                            };

                            recur(classType, 0);
                        },
                    );
                });
                this.emitLine("return j;");
            },
        );
        this.ensureBlankLine();

        /* Create className to string generator function */
        this.emitBlock(
            [
                "char * cJSON_Print",
                className,
                "(",
                this.withConst(["struct ", className]),
                " * x)",
            ],
            () => {
                this.emitLine("char * s = NULL;");
                this.emitBlock(["if (NULL != x)"], () => {
                    this.emitLine(
                        "cJSON * j = cJSON_Create",
                        className,
                        "(x);",
                    );
                    this.emitBlock(["if (NULL != j)"], () => {
                        this.emitLine(
                            this._options.printStyle
                                ? "s = cJSON_PrintUnformatted(j);"
                                : "s = cJSON_Print(j);",
                        );
                        this.emitLine("cJSON_Delete(j);");
                    });
                });
                this.emitLine("return s;");
            },
        );
        this.ensureBlankLine();

        /* Create className delete function */
        this.emitBlock(
            ["void cJSON_Delete", className, "(struct ", className, " * x)"],
            () => {
                this.emitBlock(["if (NULL != x)"], () => {
                    const recur = (type: Type, level: number) => {
                        if (type instanceof ArrayType) {
                            const child_level = level + 1;
                            const cJSON = this.quicktypeTypeToCJSON(
                                type.items,
                                false,
                            );
                            this.emitLine(
                                cJSON.cType,
                                " * x",
                                child_level.toString(),
                                " = list_get_head(x",
                                level.toString(),
                                ");",
                            );
                            this.emitBlock(
                                [
                                    "while (NULL != x",
                                    child_level.toString(),
                                    ")",
                                ],
                                () => {
                                    if (cJSON.cjsonType === "cJSON_Array") {
                                        recur(type.items, child_level);
                                        this.emitLine(
                                            cJSON.deleteType,
                                            "(x",
                                            child_level.toString(),
                                            ");",
                                        );
                                    } else if (
                                        cJSON.cjsonType === "cJSON_Map"
                                    ) {
                                        this.emitDeleteNestedCollection(type, [
                                            "x",
                                            child_level.toString(),
                                        ]);
                                    } else if (
                                        cJSON.cjsonType === "cJSON_Invalid" ||
                                        cJSON.cjsonType === "cJSON_NULL"
                                    ) {
                                        /* Nothing to do */
                                    } else {
                                        this.emitLine(
                                            cJSON.deleteType,
                                            "(x",
                                            child_level.toString(),
                                            ");",
                                        );
                                    }

                                    this.emitLine(
                                        "x",
                                        child_level.toString(),
                                        " = list_get_next(x",
                                        level.toString(),
                                        ");",
                                    );
                                },
                            );
                        } else if (type instanceof ClassType) {
                            this.forEachClassProperty(
                                type,
                                "none",
                                (name, _jsonName, property) => {
                                    const cJSON = this.quicktypeTypeToCJSON(
                                        property.type,
                                        property.isOptional,
                                    );
                                    if (
                                        cJSON.cjsonType === "cJSON_Array" &&
                                        cJSON.items !== undefined
                                    ) {
                                        const child_level = level + 1;
                                        this.emitBlock(
                                            [
                                                "if (NULL != x",
                                                level > 0
                                                    ? level.toString()
                                                    : "",
                                                "->",
                                                name,
                                                ")",
                                            ],
                                            () => {
                                                this.emitLine(
                                                    // @ts-expect-error awaiting refactor
                                                    cJSON.items?.cType,
                                                    " * x",
                                                    child_level.toString(),
                                                    " = list_get_head(x",
                                                    level > 0
                                                        ? level.toString()
                                                        : "",
                                                    "->",
                                                    name,
                                                    ");",
                                                );
                                                this.emitBlock(
                                                    [
                                                        "while (NULL != x",
                                                        child_level.toString(),
                                                        ")",
                                                    ],
                                                    () => {
                                                        if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                                "cJSON_Array" &&
                                                            !this.hasNullableArrayItem(
                                                                cJSON.items,
                                                            )
                                                        ) {
                                                            if (
                                                                property.type instanceof
                                                                ArrayType
                                                            ) {
                                                                recur(
                                                                    property
                                                                        .type
                                                                        .items,
                                                                    child_level,
                                                                );
                                                                this.emitLine(
                                                                    cJSON.items
                                                                        ?.deleteType,
                                                                    "(x",
                                                                    child_level.toString(),
                                                                    ");",
                                                                );
                                                            } else {
                                                                panic(
                                                                    "Invalid type",
                                                                );
                                                            }
                                                        } else if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                                "cJSON_Map" ||
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                                "cJSON_Array"
                                                        ) {
                                                            this.emitDeleteNestedCollection(
                                                                property.type,
                                                                [
                                                                    "x",
                                                                    child_level.toString(),
                                                                ],
                                                            );
                                                        } else if (
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                                "cJSON_Invalid" ||
                                                            cJSON.items
                                                                ?.cjsonType ===
                                                                "cJSON_NULL"
                                                        ) {
                                                            /* Nothing to do */
                                                        } else if (
                                                            cJSON.items
                                                                ?.isNullable
                                                        ) {
                                                            this.emitBlock(
                                                                [
                                                                    "if ((void *)0xDEADBEEF != x",
                                                                    child_level.toString(),
                                                                    ")",
                                                                ],
                                                                () => {
                                                                    this.emitLine(
                                                                        // @ts-expect-error awaiting refactor
                                                                        cJSON
                                                                            .items
                                                                            ?.deleteType,
                                                                        "(x",
                                                                        child_level.toString(),
                                                                        ");",
                                                                    );
                                                                },
                                                            );
                                                        } else {
                                                            this.emitLine(
                                                                // @ts-expect-error awaiting refactor
                                                                cJSON.items
                                                                    ?.deleteType,
                                                                "(x",
                                                                child_level.toString(),
                                                                ");",
                                                            );
                                                        }

                                                        this.emitLine(
                                                            "x",
                                                            child_level.toString(),
                                                            " = list_get_next(x",
                                                            level > 0
                                                                ? level.toString()
                                                                : "",
                                                            "->",
                                                            name,
                                                            ");",
                                                        );
                                                    },
                                                );
                                                this.emitLine(
                                                    cJSON.deleteType,
                                                    "(x",
                                                    level > 0
                                                        ? level.toString()
                                                        : "",
                                                    "->",
                                                    name,
                                                    ");",
                                                );
                                            },
                                        );
                                    } else if (
                                        cJSON.cjsonType === "cJSON_Map" &&
                                        cJSON.items !== undefined
                                    ) {
                                        const child_level = level + 1;
                                        this.emitBlock(
                                            [
                                                "if (NULL != x",
                                                level > 0
                                                    ? level.toString()
                                                    : "",
                                                "->",
                                                name,
                                                ")",
                                            ],
                                            () => {
                                                this.emitLine(
                                                    "char **keys",
                                                    child_level.toString(),
                                                    " = NULL;",
                                                );
                                                this.emitLine(
                                                    "size_t count",
                                                    child_level.toString(),
                                                    " = hashtable_get_keys(x",
                                                    level > 0
                                                        ? level.toString()
                                                        : "",
                                                    "->",
                                                    name,
                                                    ", &keys",
                                                    child_level.toString(),
                                                    ");",
                                                );
                                                this.emitBlock(
                                                    [
                                                        "if (NULL != keys",
                                                        child_level.toString(),
                                                        ")",
                                                    ],
                                                    () => {
                                                        this.emitBlock(
                                                            [
                                                                "for (size_t index",
                                                                child_level.toString(),
                                                                " = 0; index",
                                                                child_level.toString(),
                                                                " < count",
                                                                child_level.toString(),
                                                                "; index",
                                                                child_level.toString(),
                                                                "++)",
                                                            ],
                                                            () => {
                                                                this.emitLine(
                                                                    // @ts-expect-error awaiting refactor
                                                                    cJSON.items
                                                                        ?.cType,
                                                                    " *x",
                                                                    child_level.toString(),
                                                                    " = hashtable_lookup(x",
                                                                    level > 0
                                                                        ? level.toString()
                                                                        : "",
                                                                    "->",
                                                                    name,
                                                                    ", keys",
                                                                    child_level.toString(),
                                                                    "[index",
                                                                    child_level.toString(),
                                                                    "]);",
                                                                );
                                                                this.emitBlock(
                                                                    [
                                                                        "if (NULL != x",
                                                                        child_level.toString(),
                                                                        ")",
                                                                    ],
                                                                    () => {
                                                                        if (
                                                                            cJSON
                                                                                .items
                                                                                ?.cjsonType ===
                                                                            "cJSON_Array"
                                                                        ) {
                                                                            if (
                                                                                property.type instanceof
                                                                                MapType
                                                                            ) {
                                                                                recur(
                                                                                    property
                                                                                        .type
                                                                                        .values,
                                                                                    child_level,
                                                                                );
                                                                                this.emitLine(
                                                                                    cJSON
                                                                                        .items
                                                                                        ?.deleteType,
                                                                                    "(x",
                                                                                    child_level.toString(),
                                                                                    ");",
                                                                                );
                                                                            } else {
                                                                                panic(
                                                                                    "Invalid type",
                                                                                );
                                                                            }
                                                                        } else if (
                                                                            cJSON
                                                                                .items
                                                                                ?.cjsonType ===
                                                                            "cJSON_Map"
                                                                        ) {
                                                                            this.emitDeleteNestedCollection(
                                                                                property.type,
                                                                                [
                                                                                    "x",
                                                                                    child_level.toString(),
                                                                                ],
                                                                            );
                                                                        } else if (
                                                                            cJSON
                                                                                .items
                                                                                ?.cjsonType ===
                                                                                "cJSON_Invalid" ||
                                                                            cJSON
                                                                                .items
                                                                                ?.cjsonType ===
                                                                                "cJSON_NULL"
                                                                        ) {
                                                                            /* Nothing to do */
                                                                        } else if (
                                                                            cJSON
                                                                                .items
                                                                                ?.isNullable
                                                                        ) {
                                                                            this.emitBlock(
                                                                                [
                                                                                    "if ((void *)0xDEADBEEF != x",
                                                                                    child_level.toString(),
                                                                                    ")",
                                                                                ],
                                                                                () => {
                                                                                    this.emitLine(
                                                                                        // @ts-expect-error awaiting refactor
                                                                                        cJSON
                                                                                            .items
                                                                                            ?.deleteType,
                                                                                        "(x",
                                                                                        child_level.toString(),
                                                                                        ");",
                                                                                    );
                                                                                },
                                                                            );
                                                                        } else {
                                                                            this.emitLine(
                                                                                // @ts-expect-error awaiting refactor
                                                                                cJSON
                                                                                    .items
                                                                                    ?.deleteType,
                                                                                "(x",
                                                                                child_level.toString(),
                                                                                ");",
                                                                            );
                                                                        }
                                                                    },
                                                                );
                                                            },
                                                        );
                                                        this.emitLine(
                                                            "cJSON_free(keys",
                                                            child_level.toString(),
                                                            ");",
                                                        );
                                                    },
                                                );
                                                this.emitLine(
                                                    cJSON.deleteType,
                                                    "(x",
                                                    level > 0
                                                        ? level.toString()
                                                        : "",
                                                    "->",
                                                    name,
                                                    ");",
                                                );
                                            },
                                        );
                                    } else if (
                                        cJSON.cjsonType === "cJSON_Invalid" ||
                                        cJSON.cjsonType === "cJSON_NULL"
                                    ) {
                                        /* Nothing to do */
                                    } else if (
                                        cJSON.cjsonType === "cJSON_String" ||
                                        cJSON.cjsonType === "cJSON_Object" ||
                                        cJSON.cjsonType === "cJSON_Union"
                                    ) {
                                        this.emitBlock(
                                            [
                                                "if (NULL != x",
                                                level > 0
                                                    ? level.toString()
                                                    : "",
                                                "->",
                                                name,
                                                ")",
                                            ],
                                            () => {
                                                this.emitLine(
                                                    cJSON.deleteType,
                                                    "(x",
                                                    level > 0
                                                        ? level.toString()
                                                        : "",
                                                    "->",
                                                    name,
                                                    ");",
                                                );
                                            },
                                        );
                                    } else if (
                                        property.isOptional ||
                                        cJSON.isNullable
                                    ) {
                                        this.emitBlock(
                                            [
                                                "if (NULL != x",
                                                level > 0
                                                    ? level.toString()
                                                    : "",
                                                "->",
                                                name,
                                                ")",
                                            ],
                                            () => {
                                                this.emitLine(
                                                    cJSON.deleteType,
                                                    "(x",
                                                    level > 0
                                                        ? level.toString()
                                                        : "",
                                                    "->",
                                                    name,
                                                    ");",
                                                );
                                            },
                                        );
                                    }
                                },
                            );
                        }
                    };

                    recur(classType, 0);
                    this.emitLine("cJSON_free(x);");
                });
            },
        );
        this.ensureBlankLine();
    }

    /**
     * Function called to create a top level header files with types and generators
     * @param type: type of the top level element
     * @param className: top level class name
     * @param includes: Array of includes
     */
    protected emitTopLevel(
        type: Type,
        className: Name,
        includes: string[],
    ): void {
        /* Create file */
        const headerFilename = this.sourcelikeToString(className).concat(".h");
        this.startHeaderFile(headerFilename);

        /* Create includes - This create too much includes but this is safer because of specific corner cases */
        includes.forEach((name) => {
            this.emitIncludeLine(name);
        });
        this.ensureBlankLine();

        /* Create types */
        this.emitTopLevelTypedef(type, className);

        /* Create prototypes */
        this.emitTopLevelPrototypes(type, className);

        if (!this._options.headerOnly) {
            /* Close header file */
            this.finishHeaderFile();

            /* Create source file */
            this.startSourceFile(headerFilename);
        }

        /* Create functions */
        this.emitTopLevelFunctions(type, className);

        this.finishCurrentFile();
    }

    /**
     * Function called to create top level typedef
     * @param type: type of the top level element
     * @param className: top level class name
     */
    protected emitTopLevelTypedef(type: Type, className: Name): void {
        this.emitBlock(
            ["struct ", className],
            () => {
                const cJSON = this.quicktypeTypeToCJSON(type, false);
                this.emitLine(
                    cJSON.cType,
                    cJSON.optionalQualifier !== "" ? " " : "",
                    cJSON.optionalQualifier,
                    " value;",
                );
            },
            "",
            true,
        );
        this.ensureBlankLine();
        this.emitTypedefAlias(type, className);
    }

    /**
     * Function called to create top level prototypes
     * @param type: type of the top level element
     * @param className: top level class name
     */
    protected emitTopLevelPrototypes(_type: Type, className: Name): void {
        this.emitLine(
            "struct ",
            className,
            " * cJSON_Parse",
            className,
            "(",
            this.withConst("char"),
            " * s);",
        );
        this.emitLine(
            "struct ",
            className,
            " * cJSON_Get",
            className,
            "Value(",
            this.withConst("cJSON"),
            " * j);",
        );
        this.emitLine(
            "cJSON * cJSON_Create",
            className,
            "(",
            this.withConst(["struct ", className]),
            " * x);",
        );
        this.emitLine(
            "char * cJSON_Print",
            className,
            "(",
            this.withConst(["struct ", className]),
            " * x);",
        );
        this.emitLine(
            "void cJSON_Delete",
            className,
            "(struct ",
            className,
            " * x);",
        );
        this.ensureBlankLine();
    }

    /**
     * Function called to create top level functions
     * @param type: type of the top level element
     * @param className: top level class name
     */
    protected emitTopLevelFunctions(type: Type, className: Name): void {
        /* Create string to className generator function */
        this.emitBlock(
            [
                "struct ",
                className,
                " * cJSON_Parse",
                className,
                "(",
                this.withConst("char"),
                " * s)",
            ],
            () => {
                this.emitLine("struct ", className, " * x = NULL;");
                this.emitBlock(["if (NULL != s)"], () => {
                    this.emitLine("cJSON * j = cJSON_Parse(s);");
                    this.emitBlock(["if (NULL != j)"], () => {
                        this.emitLine("x = cJSON_Get", className, "Value(j);");
                        this.emitLine("cJSON_Delete(j);");
                    });
                });
                this.emitLine("return x;");
            },
        );
        this.ensureBlankLine();

        /* Create cJSON to className generator function */
        this.emitBlock(
            [
                "struct ",
                className,
                " * cJSON_Get",
                className,
                "Value(",
                this.withConst("cJSON"),
                " * j)",
            ],
            () => {
                this.emitLine("struct ", className, " * x = NULL;");
                this.emitBlock(["if (NULL != j)"], () => {
                    this.emitBlock(
                        [
                            "if (NULL != (x = cJSON_malloc(sizeof(struct ",
                            className,
                            "))))",
                        ],
                        () => {
                            this.emitLine(
                                "memset(x, 0, sizeof(struct ",
                                className,
                                "));",
                            );
                            const cJSON = this.quicktypeTypeToCJSON(
                                type,
                                false,
                            );
                            if (
                                cJSON.cjsonType === "cJSON_Array" &&
                                cJSON.items !== undefined
                            ) {
                                const items = cJSON.items;
                                this.emitLine(
                                    "x->value = list_create(false, NULL);",
                                );
                                this.emitBlock(
                                    ["if (NULL != x->value)"],
                                    () => {
                                        this.emitLine("cJSON * e = NULL;");
                                        this.emitBlock(
                                            ["cJSON_ArrayForEach(e, j)"],
                                            () => {
                                                const add = (
                                                    cJSON: TypeCJSON,
                                                ) => {
                                                    if (
                                                        cJSON.items
                                                            ?.cjsonType ===
                                                        "cJSON_Array"
                                                    ) {
                                                        this.emitParseNestedCollection(
                                                            type,
                                                            "e",
                                                            (nested) => {
                                                                this.emitAddToCollection(
                                                                    type,
                                                                    "x->value",
                                                                    "e",
                                                                    nested,
                                                                );
                                                            },
                                                        );
                                                    } else if (
                                                        cJSON.items
                                                            ?.cjsonType ===
                                                        "cJSON_Map"
                                                    ) {
                                                        this.emitParseNestedCollection(
                                                            type,
                                                            "e",
                                                            (nested) => {
                                                                this.emitAddToCollection(
                                                                    type,
                                                                    "x->value",
                                                                    "e",
                                                                    nested,
                                                                );
                                                            },
                                                        );
                                                    } else if (
                                                        cJSON.items
                                                            ?.cjsonType ===
                                                            "cJSON_Invalid" ||
                                                        cJSON.items
                                                            ?.cjsonType ===
                                                            "cJSON_NULL"
                                                    ) {
                                                        this.emitLine(
                                                            "list_add_tail(x->value, (",
                                                            cJSON.items?.cType,
                                                            " *)0xDEADBEAF, sizeof(",
                                                            cJSON.items?.cType,
                                                            " *));",
                                                        );
                                                    } else if (
                                                        cJSON.items
                                                            ?.cjsonType ===
                                                        "cJSON_String"
                                                    ) {
                                                        this.emitLine(
                                                            "list_add_tail(x->value, strdup(",
                                                            cJSON.items
                                                                ?.getValue,
                                                            "(e)), sizeof(",
                                                            cJSON.items?.cType,
                                                            " *));",
                                                        );
                                                    } else if (
                                                        cJSON.items
                                                            ?.deleteType ===
                                                        "cJSON_free"
                                                    ) {
                                                        this.emitLine(
                                                            cJSON.items.cType,
                                                            " * item = cJSON_malloc(sizeof(*item));",
                                                        );
                                                        this.emitLine(
                                                            "if (NULL != item) { *item = ",
                                                            cJSON.items
                                                                .getValue,
                                                            "(e); list_add_tail(x->value, item, sizeof(*item)); }",
                                                        );
                                                    } else {
                                                        this.emitLine(
                                                            "list_add_tail(x->value, ",
                                                            // @ts-expect-error awaiting refactor
                                                            cJSON.items
                                                                ?.getValue,
                                                            "(e), sizeof(",
                                                            cJSON.items?.cType,
                                                            " *));",
                                                        );
                                                    }
                                                };

                                                if (
                                                    !items.isNullable &&
                                                    items.isType !== ""
                                                ) {
                                                    this.emitLine(
                                                        "if (!",
                                                        items.isType,
                                                        "(e)) { cJSON_Delete",
                                                        className,
                                                        "(x); return NULL; }",
                                                    );
                                                }

                                                if (items.isNullable) {
                                                    this.emitBlock(
                                                        [
                                                            "if (!cJSON_IsNull(e))",
                                                        ],
                                                        () => {
                                                            add(cJSON);
                                                        },
                                                    );
                                                    this.emitBlock(
                                                        ["else"],
                                                        () => {
                                                            this.emitLine(
                                                                "list_add_tail(x->value, (void *)0xDEADBEEF, sizeof(void *));",
                                                            );
                                                        },
                                                    );
                                                } else {
                                                    add(cJSON);
                                                }
                                            },
                                        );
                                    },
                                );
                            } else if (
                                cJSON.cjsonType === "cJSON_Map" &&
                                cJSON.items !== undefined
                            ) {
                                this.emitLine(
                                    "x->value = hashtable_create(",
                                    this.hashtableSize,
                                    ", false);",
                                );
                                this.emitBlock(
                                    ["if (NULL != x->value)"],
                                    () => {
                                        this.emitLine("cJSON * e = NULL;");
                                        this.emitBlock(
                                            ["cJSON_ArrayForEach(e, j)"],
                                            () => {
                                                const add = (
                                                    cJSON: TypeCJSON,
                                                ) => {
                                                    if (
                                                        cJSON.items
                                                            ?.cjsonType ===
                                                        "cJSON_Array"
                                                    ) {
                                                        this.emitParseNestedCollection(
                                                            type,
                                                            "e",
                                                            (nested) => {
                                                                this.emitAddToCollection(
                                                                    type,
                                                                    "x->value",
                                                                    "e",
                                                                    nested,
                                                                );
                                                            },
                                                        );
                                                    } else if (
                                                        cJSON.items
                                                            ?.cjsonType ===
                                                        "cJSON_Map"
                                                    ) {
                                                        this.emitParseNestedCollection(
                                                            type,
                                                            "e",
                                                            (nested) => {
                                                                this.emitAddToCollection(
                                                                    type,
                                                                    "x->value",
                                                                    "e",
                                                                    nested,
                                                                );
                                                            },
                                                        );
                                                    } else if (
                                                        cJSON.items
                                                            ?.cjsonType ===
                                                            "cJSON_Invalid" ||
                                                        cJSON.items
                                                            ?.cjsonType ===
                                                            "cJSON_NULL"
                                                    ) {
                                                        this.emitLine(
                                                            "hashtable_add(x->value, e->string, (",
                                                            cJSON.items?.cType,
                                                            " *)0xDEADBEEF, sizeof(",
                                                            cJSON.items?.cType,
                                                            " *));",
                                                        );
                                                    } else if (
                                                        cJSON.items
                                                            ?.cjsonType ===
                                                        "cJSON_String"
                                                    ) {
                                                        this.emitLine(
                                                            "hashtable_add(x->value, e->string, strdup(",
                                                            cJSON.items
                                                                ?.getValue,
                                                            "(e)), sizeof(",
                                                            cJSON.items?.cType,
                                                            " *));",
                                                        );
                                                    } else {
                                                        this.emitLine(
                                                            "hashtable_add(x->value, e->string, ",
                                                            // @ts-expect-error awaiting refactor
                                                            cJSON.items
                                                                ?.getValue,
                                                            "(e), sizeof(",
                                                            cJSON.items?.cType,
                                                            " *));",
                                                        );
                                                    }
                                                };

                                                if (cJSON.items?.isNullable) {
                                                    this.emitBlock(
                                                        [
                                                            "if (!cJSON_IsNull(e))",
                                                        ],
                                                        () => {
                                                            add(cJSON);
                                                        },
                                                    );
                                                    this.emitBlock(
                                                        ["else"],
                                                        () => {
                                                            this.emitLine(
                                                                "hashtable_add(x->value, e->string, (void *)0xDEADBEEF, sizeof(void *));",
                                                            );
                                                        },
                                                    );
                                                } else {
                                                    add(cJSON);
                                                }
                                            },
                                        );
                                    },
                                );
                            } else if (cJSON.cjsonType === "cJSON_Invalid") {
                                /* Nothing to do */
                            } else if (cJSON.cjsonType === "cJSON_NULL") {
                                this.emitLine(
                                    "x->value = (",
                                    cJSON.cType,
                                    " *)0xDEADBEEF;",
                                );
                            } else if (cJSON.cjsonType === "cJSON_String") {
                                this.emitLine(
                                    "x->value = strdup(",
                                    cJSON.getValue,
                                    "(j));",
                                );
                            } else {
                                this.emitLine(
                                    "x->value = ",
                                    cJSON.getValue,
                                    "(j);",
                                );
                            }
                        },
                    );
                });
                this.emitLine("return x;");
            },
        );
        this.ensureBlankLine();

        /* Create className to cJSON generator function */
        this.emitBlock(
            [
                "cJSON * cJSON_Create",
                className,
                "(",
                this.withConst(["struct ", className]),
                " * x)",
            ],
            () => {
                this.emitLine("cJSON * j = NULL;");
                this.emitBlock(["if (NULL != x)"], () => {
                    const cJSON = this.quicktypeTypeToCJSON(type, false);
                    if (
                        cJSON.cjsonType === "cJSON_Array" &&
                        cJSON.items !== undefined
                    ) {
                        this.emitBlock(["if (NULL != x->value)"], () => {
                            this.emitLine("j = ", cJSON.createObject, "();");
                            this.emitBlock(["if (NULL != j)"], () => {
                                this.emitLine(
                                    // @ts-expect-error awaiting refactor
                                    cJSON.items?.cType,
                                    " * x1 = list_get_head(x->value);",
                                );
                                this.emitBlock(["while (NULL != x1)"], () => {
                                    const add = (cJSON: TypeCJSON) => {
                                        if (
                                            cJSON.items?.cjsonType ===
                                            "cJSON_Array"
                                        ) {
                                            this.emitCreateNestedCollection(
                                                type,
                                                "x1",
                                                (nested) => {
                                                    this.emitLine(
                                                        "cJSON_AddItemToArray(",
                                                        "j",
                                                        ", ",
                                                        nested,
                                                        ");",
                                                    );
                                                },
                                            );
                                        } else if (
                                            cJSON.items?.cjsonType ===
                                            "cJSON_Map"
                                        ) {
                                            this.emitCreateNestedCollection(
                                                type,
                                                "x1",
                                                (nested) => {
                                                    this.emitLine(
                                                        "cJSON_AddItemToArray(",
                                                        "j",
                                                        ", ",
                                                        nested,
                                                        ");",
                                                    );
                                                },
                                            );
                                        } else if (
                                            cJSON.items?.cjsonType ===
                                            "cJSON_Invalid"
                                        ) {
                                            /* Nothing to do */
                                        } else if (
                                            cJSON.items?.cjsonType ===
                                            "cJSON_NULL"
                                        ) {
                                            this.emitLine(
                                                "cJSON_AddItemToArray(j, ",
                                                cJSON.items?.createObject,
                                                "());",
                                            );
                                        } else if (
                                            cJSON.items?.cjsonType ===
                                                "cJSON_String" ||
                                            cJSON.items?.cjsonType ===
                                                "cJSON_Object" ||
                                            cJSON.items?.cjsonType ===
                                                "cJSON_Union"
                                        ) {
                                            this.emitLine(
                                                "cJSON_AddItemToArray(j, ",
                                                cJSON.items?.createObject,
                                                "(x1));",
                                            );
                                        } else {
                                            this.emitLine(
                                                "cJSON_AddItemToArray(j, ",
                                                // @ts-expect-error awaiting refactor
                                                cJSON.items?.createObject,
                                                "(*x1));",
                                            );
                                        }
                                    };

                                    if (cJSON.items?.isNullable) {
                                        this.emitBlock(
                                            ["if ((void *)0xDEADBEEF != x1)"],
                                            () => {
                                                add(cJSON);
                                            },
                                        );
                                        this.emitBlock(["else"], () => {
                                            this.emitLine(
                                                "cJSON_AddItemToArray(j, cJSON_CreateNull());",
                                            );
                                        });
                                    } else {
                                        add(cJSON);
                                    }

                                    this.emitLine(
                                        "x1 = list_get_next(x->value);",
                                    );
                                });
                            });
                        });
                    } else if (
                        cJSON.cjsonType === "cJSON_Map" &&
                        cJSON.items !== undefined
                    ) {
                        this.emitBlock(["if (NULL != x->value)"], () => {
                            this.emitLine("j = ", cJSON.createObject, "();");
                            this.emitBlock(["if (NULL != j)"], () => {
                                this.emitLine("char **keys = NULL;");
                                this.emitLine(
                                    "size_t count = hashtable_get_keys(x->value, &keys);",
                                );
                                this.emitBlock(["if (NULL != keys)"], () => {
                                    this.emitBlock(
                                        [
                                            "for (size_t index = 0; index < count; index++)",
                                        ],
                                        () => {
                                            this.emitLine(
                                                // @ts-expect-error awaiting refactor
                                                cJSON.items?.cType,
                                                " *x2 = hashtable_lookup(x->value, keys[index]);",
                                            );
                                            const add = (cJSON: TypeCJSON) => {
                                                if (
                                                    cJSON.items?.cjsonType ===
                                                    "cJSON_Array"
                                                ) {
                                                    this.emitCreateNestedCollection(
                                                        type,
                                                        "x2",
                                                        (nested) => {
                                                            this.emitLine(
                                                                "cJSON_AddItemToObject(",
                                                                "j",
                                                                ", ",
                                                                "keys[index]",
                                                                ", ",
                                                                nested,
                                                                ");",
                                                            );
                                                        },
                                                    );
                                                } else if (
                                                    cJSON.items?.cjsonType ===
                                                    "cJSON_Map"
                                                ) {
                                                    this.emitCreateNestedCollection(
                                                        type,
                                                        "x2",
                                                        (nested) => {
                                                            this.emitLine(
                                                                "cJSON_AddItemToObject(",
                                                                "j",
                                                                ", ",
                                                                "keys[index]",
                                                                ", ",
                                                                nested,
                                                                ");",
                                                            );
                                                        },
                                                    );
                                                } else if (
                                                    cJSON.items?.cjsonType ===
                                                    "cJSON_Invalid"
                                                ) {
                                                    /* Nothing to do */
                                                } else if (
                                                    cJSON.items?.cjsonType ===
                                                    "cJSON_NULL"
                                                ) {
                                                    this.emitLine(
                                                        cJSON.addToObject,
                                                        "(j, keys[index], ",
                                                        cJSON.items
                                                            ?.createObject,
                                                        "());",
                                                    );
                                                } else if (
                                                    cJSON.items?.cjsonType ===
                                                        "cJSON_String" ||
                                                    cJSON.items?.cjsonType ===
                                                        "cJSON_Object" ||
                                                    cJSON.items?.cjsonType ===
                                                        "cJSON_Union"
                                                ) {
                                                    this.emitLine(
                                                        cJSON.addToObject,
                                                        "(j, keys[index], ",
                                                        cJSON.items
                                                            ?.createObject,
                                                        "(x2));",
                                                    );
                                                } else {
                                                    this.emitLine(
                                                        cJSON.addToObject,
                                                        "(j, keys[index], ",
                                                        // @ts-expect-error awaiting refactor
                                                        cJSON.items
                                                            ?.createObject,
                                                        "(*x2));",
                                                    );
                                                }
                                            };

                                            if (cJSON.items?.isNullable) {
                                                this.emitBlock(
                                                    [
                                                        "if ((void *)0xDEADBEEF != x2)",
                                                    ],
                                                    () => {
                                                        add(cJSON);
                                                    },
                                                );
                                                this.emitBlock(["else"], () => {
                                                    this.emitLine(
                                                        cJSON.addToObject,
                                                        "(j, keys[index], cJSON_CreateNull());",
                                                    );
                                                });
                                            } else {
                                                add(cJSON);
                                            }
                                        },
                                    );
                                    this.emitLine("cJSON_free(keys);");
                                });
                            });
                        });
                    } else if (cJSON.cjsonType === "cJSON_Invalid") {
                        /* Nothing to do */
                    } else if (cJSON.cjsonType === "cJSON_NULL") {
                        this.emitLine("j = ", cJSON.createObject, "();");
                    } else {
                        this.emitLine(
                            "j = ",
                            cJSON.createObject,
                            "(x->value);",
                        );
                    }
                });
                this.emitLine("return j;");
            },
        );
        this.ensureBlankLine();

        /* Create className to string generator function */
        this.emitBlock(
            [
                "char * cJSON_Print",
                className,
                "(",
                this.withConst(["struct ", className]),
                " * x)",
            ],
            () => {
                this.emitLine("char * s = NULL;");
                this.emitBlock(["if (NULL != x)"], () => {
                    this.emitLine(
                        "cJSON * j = cJSON_Create",
                        className,
                        "(x);",
                    );
                    this.emitBlock(["if (NULL != j)"], () => {
                        this.emitLine("s = cJSON_Print(j);");
                        this.emitLine("cJSON_Delete(j);");
                    });
                });
                this.emitLine("return s;");
            },
        );
        this.ensureBlankLine();

        /* Create className delete function */
        this.emitBlock(
            ["void cJSON_Delete", className, "(struct ", className, " * x)"],
            () => {
                this.emitBlock(["if (NULL != x)"], () => {
                    const cJSON = this.quicktypeTypeToCJSON(type, false);
                    if (
                        cJSON.cjsonType === "cJSON_Array" &&
                        cJSON.items !== undefined
                    ) {
                        this.emitBlock(["if (NULL != x->value)"], () => {
                            this.emitLine(
                                // @ts-expect-error awaiting refactor
                                cJSON.items?.cType,
                                " * x1 = list_get_head(x->value);",
                            );
                            this.emitBlock(["while (NULL != x1)"], () => {
                                if (cJSON.items?.isNullable) {
                                    this.emitBlock(
                                        ["if ((void *)0xDEADBEEF != x1)"],
                                        () => {
                                            this.emitDeleteTopLevelItem(
                                                type,
                                                "x1",
                                            );
                                        },
                                    );
                                } else {
                                    this.emitDeleteTopLevelItem(type, "x1");
                                }

                                this.emitLine("x1 = list_get_next(x->value);");
                            });
                            this.emitLine(cJSON.deleteType, "(x->value);");
                        });
                    } else if (
                        cJSON.cjsonType === "cJSON_Map" &&
                        cJSON.items !== undefined
                    ) {
                        this.emitBlock(["if (NULL != x->value)"], () => {
                            this.emitLine("char **keys = NULL;");
                            this.emitLine(
                                "size_t count = hashtable_get_keys(x->value, &keys);",
                            );
                            this.emitBlock(["if (NULL != keys)"], () => {
                                this.emitBlock(
                                    [
                                        "for (size_t index = 0; index < count; index++)",
                                    ],
                                    () => {
                                        this.emitLine(
                                            // @ts-expect-error awaiting refactor
                                            cJSON.items?.cType,
                                            " *x2 = hashtable_lookup(x->value, keys[index]);",
                                        );
                                        this.emitBlock(
                                            ["if (NULL != x2)"],
                                            () => {
                                                if (cJSON.items?.isNullable) {
                                                    this.emitBlock(
                                                        [
                                                            "if ((",
                                                            cJSON.items?.cType,
                                                            " *)0xDEADBEEF != x2)",
                                                        ],
                                                        () => {
                                                            this.emitDeleteTopLevelItem(
                                                                type,
                                                                "x2",
                                                            );
                                                        },
                                                    );
                                                } else {
                                                    this.emitDeleteTopLevelItem(
                                                        type,
                                                        "x2",
                                                    );
                                                }
                                            },
                                        );
                                    },
                                );
                                this.emitLine("cJSON_free(keys);");
                            });
                            this.emitLine(cJSON.deleteType, "(x->value);");
                        });
                    } else if (
                        cJSON.cjsonType === "cJSON_Invalid" ||
                        cJSON.cjsonType === "cJSON_NULL"
                    ) {
                        /* Nothing to do */
                    } else if (
                        cJSON.cjsonType === "cJSON_String" ||
                        cJSON.cjsonType === "cJSON_Object" ||
                        cJSON.cjsonType === "cJSON_Union"
                    ) {
                        this.emitLine(cJSON.deleteType, "(x->value);");
                    } else {
                        /* Nothing to do */
                    }

                    this.emitLine("cJSON_free(x);");
                });
            },
        );
        this.ensureBlankLine();
    }

    /**
     * Convert quicktype type to cJSON type
     * @param t: quicktype type
     * @param isOptional: true if the field is optional
     * @param isNullable: true if the field is nullable
     * @return cJSON type
     */
    protected quicktypeTypeToCJSON(
        t: Type,
        isOptional: boolean,
        isNullable = false,
    ): TypeCJSON {
        /* Compute cJSON type */
        return matchType<TypeCJSON>(
            t,
            (_anyType) => {
                return {
                    cType: "cJSON",
                    optionalQualifier: "*",
                    cjsonType: "cJSON_Object",
                    isType: "",
                    getValue: "quicktype_cJSON_Duplicate",
                    addToObject: "cJSON_AddItemToObject",
                    createObject: "quicktype_cJSON_Duplicate",
                    deleteType: "cJSON_Delete",
                    items: undefined,
                    isNullable,
                };
            },
            (_nullType) => {
                return {
                    cType: "void",
                    optionalQualifier: "*",
                    cjsonType: "cJSON_NULL",
                    isType: "cJSON_IsNull",
                    getValue: "",
                    addToObject: "cJSON_AddNullToObject",
                    createObject: "cJSON_CreateNull",
                    deleteType: "cJSON_free",
                    items: undefined,
                    isNullable,
                };
            },
            (_boolType) => {
                return {
                    cType: "bool",
                    optionalQualifier: isOptional === true ? "*" : "",
                    cjsonType: "cJSON_Bool",
                    isType: "cJSON_IsBool",
                    getValue: "cJSON_IsTrue",
                    addToObject: "cJSON_AddBoolToObject",
                    createObject: "cJSON_CreateBool",
                    deleteType: "cJSON_free",
                    items: undefined,
                    isNullable,
                };
            },
            (_integerType) => {
                return {
                    cType: this.typeIntegerSize,
                    optionalQualifier: isOptional === true ? "*" : "",
                    cjsonType: "cJSON_Integer",
                    isType: "quicktype_cJSON_IsInteger",
                    getValue: "cJSON_GetNumberValue",
                    addToObject: "cJSON_AddNumberToObject",
                    createObject: "cJSON_CreateNumber",
                    deleteType: "cJSON_free",
                    items: undefined,
                    isNullable,
                };
            },
            (_doubleType) => {
                return {
                    cType: "double",
                    optionalQualifier: isOptional === true ? "*" : "",
                    cjsonType: "cJSON_Number",
                    isType: "cJSON_IsNumber",
                    getValue: "cJSON_GetNumberValue",
                    addToObject: "cJSON_AddNumberToObject",
                    createObject: "cJSON_CreateNumber",
                    deleteType: "cJSON_free",
                    items: undefined,
                    isNullable,
                };
            },
            (_stringType) => {
                return {
                    cType: "char",
                    optionalQualifier: "*",
                    cjsonType: "cJSON_String",
                    isType: "cJSON_IsString",
                    getValue: "cJSON_GetStringValue",
                    addToObject: "cJSON_AddStringToObject",
                    createObject: "cJSON_CreateString",
                    deleteType: "cJSON_free",
                    items: undefined,
                    isNullable,
                };
            },
            (arrayType) => {
                const items = this.quicktypeTypeToCJSON(arrayType.items, false);
                return {
                    cType: "list_t",
                    optionalQualifier: "*",
                    cjsonType: "cJSON_Array",
                    isType: "cJSON_IsArray",
                    getValue: "cJSON_GetArrayItem",
                    addToObject: "cJSON_AddItemToObject",
                    createObject: "cJSON_CreateArray",
                    deleteType: "list_release",
                    items,
                    isNullable,
                };
            },
            (classType) => {
                return {
                    cType: ["struct ", this.nameForNamedType(classType)],
                    optionalQualifier: "*",
                    cjsonType: "cJSON_Object",
                    isType: "cJSON_IsObject",
                    getValue: [
                        "cJSON_Get",
                        this.nameForNamedType(classType),
                        "Value",
                    ],
                    addToObject: "cJSON_AddItemToObject",
                    createObject: [
                        "cJSON_Create",
                        this.nameForNamedType(classType),
                    ],
                    deleteType: [
                        "cJSON_Delete",
                        this.nameForNamedType(classType),
                    ],
                    items: undefined,
                    isNullable,
                };
            },
            (mapType) => {
                const items = this.quicktypeTypeToCJSON(mapType.values, false);
                return {
                    cType: "hashtable_t",
                    optionalQualifier: "*",
                    cjsonType: "cJSON_Map",
                    isType: "cJSON_IsObject",
                    getValue: "",
                    addToObject: "cJSON_AddItemToObject",
                    createObject: "cJSON_CreateObject",
                    deleteType: "hashtable_release",
                    items,
                    isNullable,
                };
            },
            (enumType) => {
                return {
                    cType: ["enum ", this.nameForNamedType(enumType)],
                    optionalQualifier: isOptional === true ? "*" : "",
                    cjsonType: "cJSON_Enum",
                    isType: "cJSON_IsString",
                    getValue: [
                        "cJSON_Get",
                        this.nameForNamedType(enumType),
                        "Value",
                    ],
                    addToObject: "cJSON_AddItemToObject",
                    createObject: [
                        "cJSON_Create",
                        this.nameForNamedType(enumType),
                    ],
                    deleteType: "cJSON_free",
                    items: undefined,
                    isNullable,
                };
            },
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null) {
                    return this.quicktypeTypeToCJSON(nullable, true, true);
                }

                return {
                    cType: ["struct ", this.nameForNamedType(unionType)],
                    optionalQualifier: "*",
                    cjsonType: "cJSON_Union",
                    isType: ["cJSON_Is", this.nameForNamedType(unionType)],
                    getValue: [
                        "cJSON_Get",
                        this.nameForNamedType(unionType),
                        "Value",
                    ],
                    addToObject: "cJSON_AddItemToObject",
                    createObject: [
                        "cJSON_Create",
                        this.nameForNamedType(unionType),
                    ],
                    deleteType: [
                        "cJSON_Delete",
                        this.nameForNamedType(unionType),
                    ],
                    items: undefined,
                    isNullable,
                };
            },
        );
    }

    /**
     * Function called to emit the comment showing how to use the code
     */
    private emitUsageComments(): void {
        this.emitUsageGuide(
            this.topLevelExamples((_t, name) => {
                const variable = modifySource(snakeCase, name);
                return [
                    [
                        "struct ",
                        name,
                        " * ",
                        variable,
                        " = cJSON_Parse",
                        name,
                        "(json);",
                    ],
                    ["char * json = cJSON_Print", name, "(", variable, ");"],
                    ["cJSON_Delete", name, "(", variable, ");"],
                ];
            }),
            [
                "DaveGamble/cJSON",
                "joelguittet/c-list",
                "joelguittet/c-hashtable",
            ],
        );
    }

    /**
     * Function called to create a header file
     * @param proposedFilename: source filename provided from stdin
     */
    protected startHeaderFile(proposedFilename: Sourcelike): void {
        /* Check if previous header file is closed, create a new file */
        assert(
            this.currentHeaderFilename === undefined,
            "Previous header file wasn't finished",
        );
        if (proposedFilename !== undefined) {
            this.currentHeaderFilename =
                this.sourcelikeToString(proposedFilename);
        }

        /* Check if header file has been created */
        if (this.currentHeaderFilename !== undefined) {
            /* Write header */
            if (this.leadingComments !== undefined) {
                this.emitComments(this.leadingComments);
            } else {
                this.emitUsageComments();
            }

            this.ensureBlankLine();

            /* Write include guard */
            this.emitLine(
                "#ifndef __",
                allUpperWordStyle(
                    this.currentHeaderFilename.replace(
                        new RegExp(/[^a-zA-Z0-9]+/, "g"),
                        "_",
                    ),
                ),
                "__",
            );
            this.emitLine(
                "#define __",
                allUpperWordStyle(
                    this.currentHeaderFilename.replace(
                        new RegExp(/[^a-zA-Z0-9]+/, "g"),
                        "_",
                    ),
                ),
                "__",
            );
            this.ensureBlankLine();

            /* Write C++ guard */
            this.emitLine("#ifdef __cplusplus");
            this.emitLine('extern "C" {');
            this.emitLine("#endif");
            this.ensureBlankLine();

            /* Write includes */
            this.emitIncludeLine("stdint.h", true);
            this.emitIncludeLine("stdbool.h", true);
            this.emitIncludeLine("stdlib.h", true);
            this.emitIncludeLine("string.h", true);
            this.emitIncludeLine("regex.h", true);
            this.emitIncludeLine("cJSON.h", true);
            this.emitIncludeLine("hashtable.h", true);
            this.emitIncludeLine("list.h", true);
            this.ensureBlankLine();

            /* Additional cJSON types */
            this.emitLine(
                "#define quicktype_cJSON_Duplicate(j) cJSON_Duplicate(j, true)",
            );
            this.emitLine("#define cJSON_Integer (1 << 18)");
            this.emitLine(
                "#define quicktype_cJSON_IsInteger(j) (cJSON_IsNumber(j) && (j)->valuedouble == (int64_t)(j)->valuedouble)",
            );
            this.emitLine("#ifndef cJSON_Bool");
            this.emitLine("#define cJSON_Bool (cJSON_True | cJSON_False)");
            this.emitLine("#endif");
            this.emitLine("#ifndef cJSON_Map");
            this.emitLine("#define cJSON_Map (1 << 16)");
            this.emitLine("#endif");
            this.emitLine("#ifndef cJSON_Enum");
            this.emitLine("#define cJSON_Enum (1 << 17)");
            this.emitLine("#endif");
            this.ensureBlankLine();

            this.emitMultiline(`#ifndef QUICKTYPE_STRLEN_CODEPOINTS
#define QUICKTYPE_STRLEN_CODEPOINTS
static inline size_t quicktype_strlen_codepoints(const char * s)
{
    size_t n = 0;
    for (; *s != '\\0'; s++) { if ((*s & 0xC0) != 0x80) { n++; } }
    return n;
}
#endif`);
            this.ensureBlankLine();
        }
    }

    /**
     * Function called to create a source file
     * @param headerFilename: filename of the header file corresponding to this source file
     */
    protected startSourceFile(headerFilename: Sourcelike): void {
        /* Check if previous source file is closed, create a new file */
        assert(
            this.currentSourceFilename === undefined,
            "Previous source file wasn't finished",
        );
        if (headerFilename !== undefined) {
            this.currentSourceFilename = this.getSourceNameFromHeaderName(
                this.sourcelikeToString(headerFilename),
            );
        }

        /* Check if source file has been created */
        if (this.currentSourceFilename !== undefined) {
            /* Include corresponding header file */
            this.emitIncludeLine(this.sourcelikeToString(headerFilename));
            this.ensureBlankLine();
        }
    }

    /**
     * Function called to close current header file
     */
    protected finishHeaderFile(): void {
        /* Check if header file has been created */
        if (this.currentHeaderFilename !== undefined) {
            /* Write C++ guard */
            this.emitLine("#ifdef __cplusplus");
            this.emitLine("}");
            this.emitLine("#endif");
            this.ensureBlankLine();

            /* Write include guard */
            this.emitLine(
                "#endif /* __",
                allUpperWordStyle(
                    this.currentHeaderFilename.replace(
                        new RegExp(/[^a-zA-Z0-9]+/, "g"),
                        "_",
                    ),
                ),
                "__ */",
            );
            this.ensureBlankLine();

            /* Close header file */
            super.finishFile(defined(this.currentHeaderFilename));
            this.currentHeaderFilename = undefined;
        }
    }

    /**
     * Function called to close current source file
     */
    protected finishSourceFile(): void {
        /* Check if source file has been created */
        if (this.currentSourceFilename !== undefined) {
            this.ensureBlankLine();

            /* Close source file */
            super.finishFile(defined(this.currentSourceFilename));
            this.currentSourceFilename = undefined;
        }
    }

    /**
     * Function called to close the current file, either the header file when
     * generating headers only, or the source file otherwise
     */
    protected finishCurrentFile(): void {
        if (this._options.headerOnly) {
            /* Close header file */
            this.finishHeaderFile();
        } else {
            /* Close source file */
            this.finishSourceFile();
        }
    }

    /**
     * Check if type need declaration before use
     * @note If returning true, canBeForwardDeclared must be declared
     * @return Always returns true
     */
    protected get needsTypeDeclarationBeforeUse(): boolean {
        return true;
    }

    /**
     * Check if type can be forward declared
     * @return true for classes, false otherwise
     */
    protected canBeForwardDeclared(type: Type): boolean {
        return type.kind === "class";
    }

    /** The legacy array emitter cannot recurse through nullable array unions. */
    private hasNullableArrayItem(item: TypeCJSON | undefined): boolean {
        while (item?.cjsonType === "cJSON_Array") {
            if (item.isNullable) return true;
            item = item.items;
        }
        return false;
    }

    /** Type of the elements of an array or map, looking through `| null`. */
    private collectionItemType(collection: Type): Type {
        const type =
            collection instanceof UnionType
                ? (nullableFromUnion(collection) ?? collection)
                : collection;
        if (type instanceof ArrayType) return type.items;
        if (type instanceof MapType) return type.values;
        return panic("Expected an array or a map");
    }

    private isMapType(collection: Type): boolean {
        return (
            this.quicktypeTypeToCJSON(collection, false).cjsonType ===
            "cJSON_Map"
        );
    }

    /**
     * Emit code adding a value to a list or hashtable
     * @param collection: type of the list or hashtable
     * @param target: the list or hashtable
     * @param element: cJSON element the value comes from, for its key
     * @param value: value to add
     */
    private emitAddToCollection(
        collection: Type,
        target: Sourcelike,
        element: Sourcelike,
        value: Sourcelike,
    ): void {
        const { cType } = this.quicktypeTypeToCJSON(
            this.collectionItemType(collection),
            false,
        );
        if (this.isMapType(collection)) {
            this.emitLine(
                "hashtable_add(",
                target,
                ", ",
                element,
                "->string, ",
                value,
                ", sizeof(",
                cType,
                " *));",
            );
        } else {
            this.emitLine(
                "list_add_tail(",
                target,
                ", ",
                value,
                ", sizeof(",
                cType,
                " *));",
            );
        }
    }

    /**
     * Emit code parsing an array or map which is itself an element of an array or map
     * @param parent: type of the array or map containing the one to parse
     * @param element: cJSON element to parse
     * @param add: callback emitting the code which stores the parsed value
     * @param depth: nesting depth, to keep variable names unique
     */
    private emitParseNestedCollection(
        parent: Type,
        element: Sourcelike,
        add: (nested: Sourcelike) => void,
        depth = 1,
    ): void {
        const collection = this.collectionItemType(parent);
        const cJSON = this.quicktypeTypeToCJSON(collection, false);
        const items = defined(cJSON.items);
        const nested = `nested${depth}`;
        const item = `item${depth}`;

        const addItem = (value: Sourcelike): void => {
            this.emitAddToCollection(collection, nested, item, value);
        };

        const parseItem = (): void => {
            if (
                items.cjsonType === "cJSON_Array" ||
                items.cjsonType === "cJSON_Map"
            ) {
                this.emitParseNestedCollection(
                    collection,
                    item,
                    addItem,
                    depth + 1,
                );
            } else if (
                items.cjsonType === "cJSON_Invalid" ||
                items.cjsonType === "cJSON_NULL"
            ) {
                addItem("(void *)0xDEADBEEF");
            } else if (items.cjsonType === "cJSON_String") {
                addItem(["strdup(", items.getValue, "(", item, "))"]);
            } else if (
                items.cjsonType === "cJSON_Object" ||
                items.cjsonType === "cJSON_Union"
            ) {
                addItem([items.getValue, "(", item, ")"]);
            } else {
                const value = `value${depth}`;
                this.emitLine(
                    items.cType,
                    " * ",
                    value,
                    " = cJSON_malloc(sizeof(",
                    items.cType,
                    "));",
                );
                this.emitBlock(["if (NULL != ", value, ")"], () => {
                    this.emitLine(
                        "* ",
                        value,
                        " = ",
                        items.getValue,
                        "(",
                        item,
                        ");",
                    );
                    addItem(value);
                });
            }
        };

        this.emitLine(
            cJSON.cType,
            " * ",
            nested,
            " = ",
            this.isMapType(collection)
                ? ["hashtable_create(", this.hashtableSize, ", false);"]
                : "list_create(false, NULL);",
        );
        this.emitBlock(["if (NULL != ", nested, ")"], () => {
            this.emitLine("cJSON * ", item, " = NULL;");
            this.emitBlock(
                ["cJSON_ArrayForEach(", item, ", ", element, ")"],
                () => {
                    if (items.isNullable) {
                        this.emitBlock(["if (cJSON_IsNull(", item, "))"], () =>
                            addItem("(void *)0xDEADBEEF"),
                        );
                    }
                    if (items.isType !== "") {
                        this.emitBlock(
                            [
                                items.isNullable ? "else if (" : "if (",
                                items.isType,
                                "(",
                                item,
                                "))",
                            ],
                            parseItem,
                        );
                    } else if (items.isNullable) {
                        this.emitBlock(["else"], parseItem);
                    } else {
                        parseItem();
                    }
                },
            );
            add(nested);
        });
    }

    /**
     * Emit code iterating over the values of a list or hashtable
     * @param collection: type of the list or hashtable
     * @param source: the list or hashtable
     * @param depth: nesting depth, to keep variable names unique
     * @param f: callback emitting the code for each value, given its key for a hashtable
     */
    private emitForEachNestedValue(
        collection: Type,
        source: Sourcelike,
        depth: number,
        f: (value: Sourcelike, key: Sourcelike) => void,
    ): void {
        const { cType } = this.quicktypeTypeToCJSON(
            this.collectionItemType(collection),
            false,
        );
        const value = `value${depth}`;
        if (!this.isMapType(collection)) {
            this.emitLine(
                cType,
                " * ",
                value,
                " = list_get_head(",
                source,
                ");",
            );
            this.emitBlock(["while (NULL != ", value, ")"], () => {
                f(value, "");
                this.emitLine(value, " = list_get_next(", source, ");");
            });
            return;
        }

        const keys = `nested_keys${depth}`;
        const count = `nested_count${depth}`;
        const index = `nested_index${depth}`;
        const key = `${keys}[${index}]`;
        this.emitLine("char ** ", keys, " = NULL;");
        this.emitLine(
            "size_t ",
            count,
            " = hashtable_get_keys(",
            source,
            ", &",
            keys,
            ");",
        );
        this.emitBlock(["if (NULL != ", keys, ")"], () => {
            this.emitBlock(
                [
                    "for (size_t ",
                    index,
                    " = 0; ",
                    index,
                    " < ",
                    count,
                    "; ",
                    index,
                    "++)",
                ],
                () => {
                    this.emitLine(
                        cType,
                        " * ",
                        value,
                        " = hashtable_lookup(",
                        source,
                        ", ",
                        key,
                        ");",
                    );
                    this.emitBlock(["if (NULL != ", value, ")"], () =>
                        f(value, key),
                    );
                },
            );
            this.emitLine("cJSON_free(", keys, ");");
        });
    }

    /**
     * Emit code creating cJSON from an array or map which is itself an element of an array or map
     * @param parent: type of the array or map containing the one to convert
     * @param source: list or hashtable to convert
     * @param add: callback emitting the code which stores the created cJSON
     * @param depth: nesting depth, to keep variable names unique
     */
    private emitCreateNestedCollection(
        parent: Type,
        source: Sourcelike,
        add: (nested: Sourcelike) => void,
        depth = 1,
    ): void {
        const collection = this.collectionItemType(parent);
        const cJSON = this.quicktypeTypeToCJSON(collection, false);
        const items = defined(cJSON.items);
        const nested = `nested${depth}`;

        this.emitLine("cJSON * ", nested, " = ", cJSON.createObject, "();");
        this.emitBlock(["if (NULL != ", nested, ")"], () => {
            this.emitForEachNestedValue(
                collection,
                source,
                depth,
                (value, key) => {
                    const addItem = (item: Sourcelike): void => {
                        if (this.isMapType(collection)) {
                            this.emitLine(
                                "cJSON_AddItemToObject(",
                                nested,
                                ", ",
                                key,
                                ", ",
                                item,
                                ");",
                            );
                        } else {
                            this.emitLine(
                                "cJSON_AddItemToArray(",
                                nested,
                                ", ",
                                item,
                                ");",
                            );
                        }
                    };

                    const createItem = (): void => {
                        if (
                            items.cjsonType === "cJSON_Array" ||
                            items.cjsonType === "cJSON_Map"
                        ) {
                            this.emitCreateNestedCollection(
                                collection,
                                value,
                                addItem,
                                depth + 1,
                            );
                        } else if (items.cjsonType === "cJSON_Invalid") {
                            /* Nothing to do */
                        } else if (items.cjsonType === "cJSON_NULL") {
                            addItem("cJSON_CreateNull()");
                        } else {
                            const isPointer =
                                items.cjsonType === "cJSON_String" ||
                                items.cjsonType === "cJSON_Object" ||
                                items.cjsonType === "cJSON_Union";
                            addItem([
                                items.createObject,
                                isPointer ? "(" : "(*",
                                value,
                                ")",
                            ]);
                        }
                    };

                    if (items.isNullable) {
                        this.emitBlock(
                            ["if ((void *)0xDEADBEEF != ", value, ")"],
                            createItem,
                        );
                        this.emitBlock(["else"], () =>
                            addItem("cJSON_CreateNull()"),
                        );
                    } else {
                        createItem();
                    }
                },
            );
            add(nested);
        });
    }

    /**
     * Emit code deleting an array or map which is itself an element of an array or map
     * @param parent: type of the array or map containing the one to delete
     * @param source: list or hashtable to delete
     * @param depth: nesting depth, to keep variable names unique
     */
    private emitDeleteNestedCollection(
        parent: Type,
        source: Sourcelike,
        depth = 1,
    ): void {
        const parentItem = this.collectionItemType(parent);
        const cJSON = this.quicktypeTypeToCJSON(parentItem, false);
        const items = defined(cJSON.items);

        const deleteCollection = (): void => {
            this.emitForEachNestedValue(parentItem, source, depth, (value) => {
                if (
                    items.cjsonType === "cJSON_Array" ||
                    items.cjsonType === "cJSON_Map"
                ) {
                    this.emitDeleteNestedCollection(
                        parentItem,
                        value,
                        depth + 1,
                    );
                } else if (
                    items.cjsonType === "cJSON_Invalid" ||
                    items.cjsonType === "cJSON_NULL"
                ) {
                    /* Nothing to do */
                } else if (items.isNullable) {
                    this.emitBlock(
                        ["if ((void *)0xDEADBEEF != ", value, ")"],
                        () => this.emitLine(items.deleteType, "(", value, ");"),
                    );
                } else {
                    this.emitLine(items.deleteType, "(", value, ");");
                }
            });
            this.emitLine(cJSON.deleteType, "(", source, ");");
        };

        if (cJSON.isNullable) {
            this.emitBlock(
                ["if ((void *)0xDEADBEEF != ", source, ")"],
                deleteCollection,
            );
        } else {
            deleteCollection();
        }
    }

    private emitDeleteTopLevelItem(topLevel: Type, value: Sourcelike): void {
        const { cjsonType, deleteType } = this.quicktypeTypeToCJSON(
            this.collectionItemType(topLevel),
            false,
        );
        if (cjsonType === "cJSON_Array" || cjsonType === "cJSON_Map") {
            this.emitDeleteNestedCollection(topLevel, value);
        } else {
            this.emitLine(deleteType, "(", value, ");");
        }
    }

    /**
     * Add const to wanted Sourcelike
     * @return Const Sourcelike
     */
    protected withConst(s: Sourcelike): Sourcelike {
        return ["const ", s];
    }

    /**
     * Emit include line
     * @param name: filename to include
     * @pram global: true if global include, false otherwise (default)
     */
    protected emitIncludeLine(name: Sourcelike, global = false): void {
        this.emitLine(
            "#include ",
            global ? "<" : '"',
            name,
            global ? ">" : '"',
        );
    }

    protected get commentLinesSpliceOnBackslash(): boolean {
        return true;
    }

    /**
     * Emit description block
     * @param lines: description block lines
     */
    protected emitDescriptionBlock(lines: Sourcelike[]): void {
        this.emitCommentLines(lines, {
            lineStart: " * ",
            beforeComment: "/**",
            afterComment: " */",
        });
    }

    /**
     * Emit code block
     * @param line: code block line
     * @param f: callback function
     * @param withName: name of the block as string
     * @param withSemicolon: true to add semicolon at the end of the block, false otherwise
     * @param withIndent: true to indent the block (default), false otherwise
     */
    protected emitBlock(
        line: Sourcelike,
        f: () => void,
        withName = "",
        withSemicolon = false,
        withIndent = true,
    ): void {
        this.emitLine(line, " {");
        this.preventBlankLine();
        if (withIndent) {
            this.indent(f);
        } else {
            f();
        }

        this.preventBlankLine();
        if (withSemicolon) {
            if (withName !== "") {
                this.emitLine("} ", withName, ";");
            } else {
                this.emitLine("};");
            }
        } else if (withName !== "") {
            this.emitLine("} ", withName);
        } else {
            this.emitLine("}");
        }
    }

    /**
     * Emit includes
     * @param type: class, union or enum type
     * @param filename: current file name
     */
    protected emitIncludes(
        type: ClassType | UnionType | EnumType,
        filename: string,
    ): void {
        /* List required includes */
        const includes: IncludeMap = new Map();
        if (type instanceof UnionType) {
            this.updateIncludes(false, includes, type);
        } else if (type instanceof ClassType) {
            this.forEachClassProperty(
                type,
                "none",
                (_name, _jsonName, property) => {
                    this.updateIncludes(true, includes, property.type);
                },
            );
        }

        /* Emit includes */
        if (includes.size > 0) {
            includes.forEach((_rec: IncludeRecord, name: string) => {
                name = name.concat(".h");
                if (name !== filename) {
                    this.emitIncludeLine(name);
                }
            });
        }

        this.ensureBlankLine();
    }

    /**
     * Compute includes
     * @param isClassMender: true if class, false otherwise
     * @param includes: include map
     * @param propertyType: property type
     */
    protected updateIncludes(
        isClassMember: boolean,
        includes: IncludeMap,
        propertyType: Type,
    ): void {
        const propTypes = this.generatedTypes(isClassMember, propertyType);
        for (const t of propTypes) {
            const typeName = this.sourcelikeToString(t.name);
            const propRecord: IncludeRecord = {
                kind: undefined,
                typeKind: undefined,
            };
            if (t.type instanceof ClassType) {
                /* We can NOT forward declare direct class members, e.g. a class type is included at level#0 */
                /* HOWEVER if it is not a direct class member, then we can SURELY forward declare it */
                propRecord.typeKind = "class";
                propRecord.kind =
                    t.level === 0
                        ? IncludeKind.Include
                        : IncludeKind.ForwardDeclare;
                if (t.forceInclude) {
                    propRecord.kind = IncludeKind.Include;
                }
            } else if (t.type instanceof EnumType) {
                propRecord.typeKind = "enum";
                propRecord.kind = IncludeKind.ForwardDeclare;
            } else if (t.type instanceof UnionType) {
                propRecord.typeKind = "union";
                /* Recurse into the union */
                const [maybeNull] = removeNullFromUnion(t.type, true);
                if (maybeNull !== undefined) {
                    /* Houston this is a variant, include it */
                    propRecord.kind = IncludeKind.Include;
                } else if (t.forceInclude) {
                    propRecord.kind = IncludeKind.Include;
                } else {
                    propRecord.kind = IncludeKind.ForwardDeclare;
                }
            }

            if (includes.has(typeName)) {
                const incKind = includes.get(typeName);
                /* If we already include the type as typed include, do not write it over with forward declare */
                if (
                    incKind !== undefined &&
                    incKind.kind === IncludeKind.ForwardDeclare
                ) {
                    includes.set(typeName, propRecord);
                }
            } else {
                includes.set(typeName, propRecord);
            }
        }
    }

    /**
     * Compute generated types
     * @param isClassMender: true if class, false otherwise
     * @param type: type
     * @return Type record array
     */
    protected generatedTypes(isClassMember: boolean, type: Type): TypeRecord[] {
        const result: TypeRecord[] = [];
        const recur = (
            forceInclude: boolean,
            isVariant: boolean,
            l: number,
            t: Type,
        ) => {
            if (t instanceof ArrayType) {
                recur(forceInclude, isVariant, l + 1, t.items);
            } else if (t instanceof ClassType) {
                result.push({
                    name: this.nameForNamedType(t),
                    type: t,
                    level: l,
                    variant: isVariant,
                    forceInclude,
                });
            } else if (t instanceof MapType) {
                recur(forceInclude, isVariant, l + 1, t.values);
            } else if (t instanceof EnumType) {
                result.push({
                    name: this.nameForNamedType(t),
                    type: t,
                    level: l,
                    variant: isVariant,
                    forceInclude: false,
                });
            } else if (t instanceof UnionType) {
                /**
                 * If we have a union as a class member and we see it as a "named union",
                 * we can safely include it as-is.
                 * HOWEVER if we define a union on its own, we must recurse into the
                 * typedefinition and include all subtypes.
                 */
                if (this.unionNeedsName(t) && isClassMember) {
                    /**
                     * This is NOT ENOUGH.
                     * We have a variant member in a class, e.g. defined with a boost::variant.
                     * The compiler can only compile the class if IT KNOWS THE SIZES
                     * OF ALL MEMBERS OF THE VARIANT.
                     * So it means that you must include ALL SUBTYPES (practically classes only)
                     * AS WELL
                     */
                    forceInclude = true;
                    result.push({
                        name: this.nameForNamedType(t),
                        type: t,
                        level: l,
                        variant: true,
                        forceInclude,
                    });
                    /** intentional "fall-through", add all subtypes as well - but forced include */
                }

                const [hasNull, nonNulls] = removeNullFromUnion(t);
                isVariant = hasNull !== null;
                /** we need to collect all the subtypes of the union */
                for (const tt of nonNulls) {
                    recur(forceInclude, isVariant, l + 1, tt);
                }
            }
        };

        recur(false, false, 0, type);
        return result;
    }

    /**
     * Get the name of the source file corresponding to a header file
     * @param headerName: header filename
     * @return Source filename
     */
    protected getSourceNameFromHeaderName(headerName: string): string {
        return headerName.replace(/\.h$/, ".c");
    }
}
