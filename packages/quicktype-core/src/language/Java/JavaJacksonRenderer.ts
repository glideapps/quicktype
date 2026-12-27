import { modifySource } from "../../Source.js";
import { iterableSome } from "collection-utils";

import type { Name } from "../../Naming.js";
import type { Sourcelike } from "../../Source.js";
import { assertNever, panic } from "../../support/Support.js";
import { camelCase } from "../../support/Strings.js";
import {
    ArrayType,
    type ClassProperty,
    ClassType,
    type DiscriminatedUnion,
    EnumType,
    type Type,
    type TypeKind,
    UnionType,
    discriminatedUnionForType,
} from "../../Type/index.js";
import {
    nullableFromUnion,
    removeNullFromUnion,
} from "../../Type/TypeUtils.js";

import { JavaRenderer } from "./JavaRenderer.js";
import { stringEscape } from "./utils.js";

export class JacksonRenderer extends JavaRenderer {
    protected readonly _converterKeywords: string[] = [
        "JsonProperty",
        "JsonSetter",
        "Nulls",
        "JsonDeserialize",
        "JsonDeserializer",
        "JsonSerialize",
        "JsonSerializer",
        "JsonParser",
        "JsonProcessingException",
        "ObjectMapper",
        "ObjectReader",
        "ObjectWriter",
        "DeserializationFeature",
        "SerializationFeature",
        "DeserializationContext",
        "SerializerProvider",
        "None",
    ];

    private mapperType(t: Type): Sourcelike {
        if (this._options.useList && t instanceof ArrayType) {
            return ["new TypeReference<", this.javaType(false, t), ">() {}"];
        }
        return [this.javaTypeWithoutGenerics(false, t), ".class"];
    }

    protected emitClassAttributes(c: ClassType, _className: Name): void {
        if (c.getProperties().size === 0)
            this.emitLine(
                "@JsonAutoDetect(fieldVisibility=JsonAutoDetect.Visibility.NONE)",
            );

        super.emitClassAttributes(c, _className);
    }

    protected annotationsForAccessor(
        _c: ClassType,
        _className: Name,
        _propertyName: Name,
        jsonName: string,
        p: ClassProperty,
        _isSetter: boolean,
    ): string[] {
        const superAnnotations = super.annotationsForAccessor(
            _c,
            _className,
            _propertyName,
            jsonName,
            p,
            _isSetter,
        );

        const annotations: string[] = [
            `@JsonProperty("${stringEscape(jsonName)}")`,
        ];

        if (_isSetter && p.type.kind === "date-time") {
            annotations.push("@JsonSetter(nulls = Nulls.FAIL)");
        }

        const propertyType =
            p.type instanceof UnionType
                ? (nullableFromUnion(p.type) ?? p.type)
                : p.type;

        switch (propertyType.kind) {
            case "date-time":
                this._dateTimeProvider.dateTimeJacksonAnnotations.forEach(
                    (annotation) => {
                        annotations.push(annotation);
                    },
                );
                break;
            case "date":
                this._dateTimeProvider.dateJacksonAnnotations.forEach(
                    (annotation) => {
                        annotations.push(annotation);
                    },
                );
                break;
            case "time":
                this._dateTimeProvider.timeJacksonAnnotations.forEach(
                    (annotation) => {
                        annotations.push(annotation);
                    },
                );
                break;
            default:
                break;
        }

        return [...superAnnotations, ...annotations];
    }

    protected importsForType(t: ClassType | UnionType | EnumType): string[] {
        if (t instanceof ClassType) {
            const imports = super.importsForType(t);
            imports.push("com.fasterxml.jackson.annotation.*");
            return imports;
        }

        if (t instanceof UnionType) {
            const imports = super.importsForType(t);
            imports.push(
                "java.io.IOException",
                "com.fasterxml.jackson.core.*",
                "com.fasterxml.jackson.databind.*",
                "com.fasterxml.jackson.databind.annotation.*",
            );
            if (this._options.useList) {
                imports.push("com.fasterxml.jackson.core.type.*");
            }

            return imports;
        }

        if (t instanceof EnumType) {
            const imports = super.importsForType(t);
            imports.push("com.fasterxml.jackson.annotation.*");
            return imports;
        }

        return assertNever(t);
    }

    protected emitUnionAttributes(_u: UnionType, unionName: Name): void {
        this.emitLine(
            "@JsonDeserialize(using = ",
            unionName,
            ".Deserializer.class)",
        );
        this.emitLine(
            "@JsonSerialize(using = ",
            unionName,
            ".Serializer.class)",
        );
    }

    protected emitUnionSerializer(u: UnionType, unionName: Name): void {
        const stringBasedObjects: TypeKind[] = [
            "uuid",
            "time",
            "date",
            "date-time",
        ];

        const tokenCase = (tokenType: string): void => {
            this.emitLine("case ", tokenType, ":");
        };

        const emitNullDeserializer = (): void => {
            this.indent(() => {
                tokenCase("VALUE_NULL");
                this.indent(() => this.emitLine("break;"));
            });
        };

        const emitDeserializerCodeForStringObjects = (
            fieldName: Sourcelike,
            kind: TypeKind,
            parseFrom: string,
        ): void => {
            switch (kind) {
                case "date":
                    this.emitLine(
                        "value.",
                        fieldName,
                        " = ",
                        this._dateTimeProvider.convertStringToDate(parseFrom),
                        ";",
                    );

                    break;
                case "time":
                    this.emitLine(
                        "value.",
                        fieldName,
                        " = ",
                        this._dateTimeProvider.convertStringToTime(parseFrom),
                        ";",
                    );

                    break;
                case "date-time":
                    this.emitLine(
                        "value.",
                        fieldName,
                        " = ",
                        this._dateTimeProvider.convertStringToDateTime(
                            parseFrom,
                        ),
                        ";",
                    );
                    break;
                case "uuid":
                    this.emitLine(
                        "value.",
                        fieldName,
                        " = UUID.fromString(",
                        parseFrom,
                        ");",
                    );

                    break;
                default:
                    panic("Requested type isnt an object!");
            }
        };

        const emitDeserializeType = (t: Type, variableFieldName = ""): void => {
            const { fieldName } = this.unionField(u, t);
            const rendered = this.javaTypeWithoutGenerics(true, t);
            if (this._options.useList && t instanceof ArrayType) {
                // The TypeReference must carry the full generic type:
                // a raw `TypeReference<List>` would make Jackson accept
                // any element type, so schema-invalid inputs (which the
                // expected-failure fixtures rely on rejecting) would
                // deserialize successfully.
                this.emitLine(
                    "value.",
                    fieldName,
                    " = jsonParser.readValueAs(new TypeReference<",
                    this.javaType(true, t),
                    ">() {});",
                );
            } else if (
                stringBasedObjects.some(
                    (stringBasedTypeKind) => t.kind === stringBasedTypeKind,
                )
            ) {
                emitDeserializerCodeForStringObjects(
                    fieldName,
                    t.kind,
                    variableFieldName,
                );
            } else if (t.kind === "string") {
                this.emitLine(
                    "value.",
                    fieldName,
                    " = ",
                    variableFieldName,
                    ";",
                );
            } else if (t.kind === "enum") {
                const { fieldType } = this.unionField(u, t, true);
                this.emitLine(
                    "value.",
                    fieldName,
                    " = ",
                    fieldType,
                    ".forValue(",
                    variableFieldName,
                    ");",
                );
            } else {
                this.emitLine(
                    "value.",
                    fieldName,
                    " = jsonParser.readValueAs(",
                    rendered,
                    ".class);",
                );
            }
        };

        const emitDeserializer = (
            tokenTypes: string[],
            kind: TypeKind,
        ): void => {
            const t = u.findMember(kind);
            if (t === undefined) return;

            this.indent(() => {
                for (const tokenType of tokenTypes) {
                    tokenCase(tokenType);
                }

                this.indent(() => {
                    emitDeserializeType(t);
                    this.emitLine("break;");
                });
            });
        };

        const emitStringDeserializer = (): void => {
            const enumType = u.findMember("enum");
            const stringType = u.findMember("string");

            if (
                stringBasedObjects.every(
                    (kind) => u.findMember(kind) === undefined,
                ) &&
                stringType === undefined &&
                enumType === undefined
            )
                return;

            this.indent(() => {
                tokenCase("VALUE_STRING");

                this.indent(() => {
                    const fromVariable = "string";
                    this.emitLine(
                        `String ${fromVariable} = jsonParser.readValueAs(String.class);`,
                    );

                    stringBasedObjects.forEach((kind) => {
                        const type = u.findMember(kind);
                        if (type !== undefined) {
                            this.emitIgnoredTryCatchBlock(() => {
                                emitDeserializeType(type, fromVariable);
                            });
                        }
                    });

                    if (enumType !== undefined) {
                        this.emitIgnoredTryCatchBlock(() => {
                            emitDeserializeType(enumType, fromVariable);
                        });
                    }

                    // String should be the last one if exists, because it cannot fail, unlike the parsers.
                    if (stringType !== undefined) {
                        emitDeserializeType(stringType, fromVariable);
                    }

                    this.emitLine("break;");
                });
            });
        };

        const emitNumberDeserializer = (): void => {
            const integerType = u.findMember("integer");
            const doubleType = u.findMember("double");
            if (doubleType === undefined && integerType === undefined) return;

            this.indent(() => {
                tokenCase("VALUE_NUMBER_INT");
                if (integerType !== undefined) {
                    this.indent(() => {
                        emitDeserializeType(integerType);
                        this.emitLine("break;");
                    });
                }

                if (doubleType !== undefined) {
                    tokenCase("VALUE_NUMBER_FLOAT");
                    this.indent(() => {
                        emitDeserializeType(doubleType);
                        this.emitLine("break;");
                    });
                }
            });
        };

        const customObjectSerializer: TypeKind[] = [
            "time",
            "date",
            "date-time",
        ];

        const serializerCodeForType = (
            type: Type,
            fieldName: Sourcelike,
        ): Sourcelike => {
            switch (type.kind) {
                case "date":
                    return this._dateTimeProvider.convertDateToString(
                        fieldName,
                    );
                case "time":
                    return this._dateTimeProvider.convertTimeToString(
                        fieldName,
                    );
                case "date-time":
                    return this._dateTimeProvider.convertDateTimeToString(
                        fieldName,
                    );
                default:
                    return panic(
                        "Requested type doesn't have custom serializer code!",
                    );
            }
        };

        const emitSerializeType = (t: Type): void => {
            const { fieldName } = this.unionField(u, t, true);

            this.emitBlock(["if (obj.", fieldName, " != null)"], () => {
                if (
                    customObjectSerializer.some(
                        (customSerializerType) =>
                            t.kind === customSerializerType,
                    )
                ) {
                    this.emitLine(
                        "jsonGenerator.writeObject(",
                        serializerCodeForType(t, ["obj.", fieldName]),
                        ");",
                    );
                } else {
                    this.emitLine(
                        "jsonGenerator.writeObject(obj.",
                        fieldName,
                        ");",
                    );
                }

                this.emitLine("return;");
            });
        };

        const [maybeNull, nonNulls] = removeNullFromUnion(u);
        const discriminated = discriminatedUnionForType(u);

        this.ensureBlankLine();
        this.emitBlock(
            [
                "static class Deserializer extends JsonDeserializer<",
                unionName,
                ">",
            ],
            () => {
                this.emitLine("@Override");
                this.emitBlock(
                    [
                        "public ",
                        unionName,
                        " deserialize(JsonParser jsonParser, DeserializationContext deserializationContext) throws IOException, JsonProcessingException",
                    ],
                    () => {
                        this.emitLine(
                            unionName,
                            " value = new ",
                            unionName,
                            "();",
                        );
                        if (discriminated !== undefined) {
                            this.emitDiscriminatedUnionDeserializer(
                                u,
                                unionName,
                                discriminated,
                            );
                            return;
                        }

                        this.emitLine("switch (jsonParser.currentToken()) {");
                        if (maybeNull !== null) emitNullDeserializer();
                        emitNumberDeserializer();
                        emitDeserializer(["VALUE_TRUE", "VALUE_FALSE"], "bool");
                        emitStringDeserializer();
                        emitDeserializer(["START_ARRAY"], "array");
                        emitDeserializer(["START_OBJECT"], "class");
                        emitDeserializer(["START_OBJECT"], "map");
                        this.indent(() =>
                            this.emitLine(
                                'default: throw new IOException("Cannot deserialize ',
                                unionName,
                                '");',
                            ),
                        );
                        this.emitLine("}");
                        this.emitLine("return value;");
                    },
                );
            },
        );
        this.ensureBlankLine();
        this.emitBlock(
            ["static class Serializer extends JsonSerializer<", unionName, ">"],
            () => {
                this.emitLine("@Override");
                this.emitBlock(
                    [
                        "public void serialize(",
                        unionName,
                        " obj, JsonGenerator jsonGenerator, SerializerProvider serializerProvider) throws IOException",
                    ],
                    () => {
                        for (const t of nonNulls) {
                            emitSerializeType(t);
                        }

                        if (maybeNull !== null) {
                            this.emitLine("jsonGenerator.writeNull();");
                        } else {
                            this.emitLine(
                                'throw new IOException("',
                                unionName,
                                ' must not be null");',
                            );
                        }
                    },
                );
            },
        );
    }

    private emitDiscriminatedUnionDeserializer(
        u: UnionType,
        unionName: Name,
        { property, values }: DiscriminatedUnion,
    ): void {
        this.emitLine("JsonNode node = jsonParser.readValueAsTree();");
        this.emitLine(
            'String discriminator = node.path("',
            stringEscape(property),
            '").asText();',
        );
        // Older versions of Java don't support `switch` for strings.
        let keyword = "if";
        values.forEach((value, o) => {
            this.emitLine(
                keyword,
                ' (discriminator.equals("',
                stringEscape(value),
                '")) {',
            );
            this.indent(() =>
                this.emitLine(
                    "value.",
                    this.unionField(u, o).fieldName,
                    " = jsonParser.getCodec().treeToValue(node, ",
                    this.javaTypeWithoutGenerics(true, o),
                    ".class);",
                ),
            );
            keyword = "} else if";
        });
        this.emitLine("} else {");
        this.indent(() =>
            this.emitLine(
                'throw new IOException("Cannot deserialize ',
                unionName,
                '");',
            ),
        );
        this.emitLine("}");
        this.emitLine("return value;");
    }

    protected emitEnumSerializationAttributes(_e: EnumType): void {
        this.emitLine("@JsonValue");
    }

    protected emitEnumDeserializationAttributes(_e: EnumType): void {
        this.emitLine("@JsonCreator");
    }

    protected emitOffsetDateTimeConverterModule(): void {
        this.emitLine("SimpleModule module = new SimpleModule();");

        if (this._dateTimeProvider.shouldEmitDateTimeConverter) {
            this.emitLine(
                "module.addDeserializer(",
                this._dateTimeProvider.dateTimeType,
                ".class, new JsonDeserializer<",
                this._dateTimeProvider.dateTimeType,
                ">() {",
            );
            this.indent(() => {
                this.emitLine("@Override");
                this.emitBlock(
                    [
                        "public ",
                        this._dateTimeProvider.dateTimeType,
                        " deserialize(JsonParser jsonParser, DeserializationContext deserializationContext) ",
                        "throws IOException, JsonProcessingException",
                    ],
                    () => {
                        this.emitLine("String value = jsonParser.getText();");
                        this.emitLine(
                            "return ",
                            this._dateTimeProvider.convertStringToDateTime(
                                "value",
                            ),
                            ";",
                        );
                    },
                );
            });
            this.emitLine("});");
        }

        if (this._options.dateTimeProvider === "java8") {
            this.emitLine(
                "module.addSerializer(",
                this._dateTimeProvider.timeType,
                ".class, new JsonSerializer<",
                this._dateTimeProvider.timeType,
                ">() {",
            );
            this.indent(() => {
                this.emitLine("@Override");
                this.emitBlock(
                    [
                        "public void serialize(",
                        this._dateTimeProvider.timeType,
                        " value, com.fasterxml.jackson.core.JsonGenerator jsonGenerator, SerializerProvider serializerProvider) ",
                        "throws IOException",
                    ],
                    () => {
                        this.emitLine(
                            "jsonGenerator.writeString(",
                            this._dateTimeProvider.convertTimeToString("value"),
                            ");",
                        );
                    },
                );
            });
            this.emitLine("});");
        }

        if (!this._dateTimeProvider.shouldEmitTimeConverter) {
            this.emitLine(
                "module.addDeserializer(",
                this._dateTimeProvider.timeType,
                ".class, new JsonDeserializer<",
                this._dateTimeProvider.timeType,
                ">() {",
            );
            this.indent(() => {
                this.emitLine("@Override");
                this.emitBlock(
                    [
                        "public ",
                        this._dateTimeProvider.timeType,
                        " deserialize(JsonParser jsonParser, DeserializationContext deserializationContext) ",
                        "throws IOException, JsonProcessingException",
                    ],
                    () => {
                        this.emitLine("String value = jsonParser.getText();");
                        this.emitLine(
                            "return ",
                            this._dateTimeProvider.convertStringToTime("value"),
                            ";",
                        );
                    },
                );
            });
            this.emitLine("});");
        }

        if (!this._dateTimeProvider.shouldEmitDateConverter) {
            this.emitLine(
                "module.addDeserializer(",
                this._dateTimeProvider.dateType,
                ".class, new JsonDeserializer<",
                this._dateTimeProvider.dateType,
                ">() {",
            );
            this.indent(() => {
                this.emitLine("@Override");
                this.emitBlock(
                    [
                        "public ",
                        this._dateTimeProvider.dateType,
                        " deserialize(JsonParser jsonParser, DeserializationContext deserializationContext) ",
                        "throws IOException, JsonProcessingException",
                    ],
                    () => {
                        this.emitLine("String value = jsonParser.getText();");
                        this.emitLine(
                            "return ",
                            this._dateTimeProvider.convertStringToDate("value"),
                            ";",
                        );
                    },
                );
            });
            this.emitLine("});");
        }

        this.emitLine("mapper.registerModule(module);");
    }

    private emitConverterUsageGuide(): void {
        const { lombok, dateTimeProvider } = this._options;
        this.emitUsageGuide(
            this.topLevelExamples((t, name) => {
                const variable = modifySource(camelCase, name);
                return [
                    [
                        this.javaType(false, t),
                        " ",
                        variable,
                        " = Converter.",
                        this.decoderName(name),
                        "(json);",
                    ],
                    [
                        "String json = Converter.",
                        this.encoderName(name),
                        "(",
                        variable,
                        ");",
                    ],
                ];
            }),
            [
                "jackson-databind",
                ...(dateTimeProvider === "java8"
                    ? ["jackson-datatype-jsr310"]
                    : []),
                ...(lombok ? ["lombok"] : []),
            ],
        );
    }

    protected emitConverterClass(): void {
        this.startFile(this._converterClassname);
        if (this.leadingComments === undefined) {
            this.emitConverterUsageGuide();
        }
        this.ensureBlankLine();
        const imports = [
            "java.io.IOException",
            "com.fasterxml.jackson.databind.*",
            "com.fasterxml.jackson.databind.module.SimpleModule",
            "com.fasterxml.jackson.core.JsonParser",
            "com.fasterxml.jackson.core.JsonProcessingException",
            "com.fasterxml.jackson.core.type.TypeReference",
            "java.util.*",
        ].concat(this._dateTimeProvider.converterImports);
        this.emitPackageAndImports(imports);
        this.ensureBlankLine();
        this.emitBlock(["public class Converter"], () => {
            this.emitLine("// Date-time helpers");
            this._dateTimeProvider.emitDateTimeConverters();

            this.emitLine("// Serialize/deserialize helpers");
            this.forEachTopLevel(
                "leading-and-interposing",
                (topLevelType, topLevelName) => {
                    const topLevelTypeRendered = this.javaType(
                        false,
                        topLevelType,
                    );
                    this.emitBlock(
                        [
                            "public static ",
                            topLevelTypeRendered,
                            " ",
                            this.decoderName(topLevelName),
                            "(String json) throws IOException",
                        ],
                        () => {
                            this.emitLine(
                                "return ",
                                this.readerGetterName(topLevelName),
                                "().readValue(json);",
                            );
                        },
                    );
                    this.ensureBlankLine();
                    this.emitBlock(
                        [
                            "public static String ",
                            this.encoderName(topLevelName),
                            "(",
                            topLevelTypeRendered,
                            " obj) throws JsonProcessingException",
                        ],
                        () => {
                            this.emitLine(
                                "return ",
                                this.writerGetterName(topLevelName),
                                "().writeValueAsString(obj);",
                            );
                        },
                    );
                },
            );
            this.forEachTopLevel(
                "leading-and-interposing",
                (topLevelType, topLevelName) => {
                    const readerName = this.fieldOrMethodName(
                        "reader",
                        topLevelName,
                    );
                    const writerName = this.fieldOrMethodName(
                        "writer",
                        topLevelName,
                    );
                    this.emitLine(
                        "private static ObjectReader ",
                        readerName,
                        ";",
                    );
                    this.emitLine(
                        "private static ObjectWriter ",
                        writerName,
                        ";",
                    );
                    this.ensureBlankLine();
                    this.emitBlock(
                        [
                            "private static void ",
                            this.methodName(
                                "instantiate",
                                "Mapper",
                                topLevelName,
                            ),
                            "()",
                        ],
                        () => {
                            const renderedForMapper =
                                this.mapperType(topLevelType);
                            this.emitLine(
                                "ObjectMapper mapper = new ObjectMapper();",
                            );
                            this.emitLine("mapper.findAndRegisterModules();");
                            this.emitLine(
                                "mapper.configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false);",
                            );
                            if (
                                iterableSome(
                                    this.typeGraph.allTypesUnordered(),
                                    (t) => t.kind === "integer",
                                )
                            ) {
                                this.emitLine(
                                    "mapper.configure(DeserializationFeature.ACCEPT_FLOAT_AS_INT, false);",
                                );
                            }
                            this.emitLine(
                                "mapper.configure(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS, false);",
                            );
                            this.emitOffsetDateTimeConverterModule();
                            this.emitLine(
                                readerName,
                                " = mapper.readerFor(",
                                renderedForMapper,
                                ");",
                            );
                            this.emitLine(
                                writerName,
                                " = mapper.writerFor(",
                                renderedForMapper,
                                ");",
                            );
                        },
                    );
                    this.ensureBlankLine();
                    this.emitBlock(
                        [
                            "private static ObjectReader ",
                            this.readerGetterName(topLevelName),
                            "()",
                        ],
                        () => {
                            this.emitLine(
                                "if (",
                                readerName,
                                " == null) ",
                                this.methodName(
                                    "instantiate",
                                    "Mapper",
                                    topLevelName,
                                ),
                                "();",
                            );
                            this.emitLine("return ", readerName, ";");
                        },
                    );
                    this.ensureBlankLine();
                    this.emitBlock(
                        [
                            "private static ObjectWriter ",
                            this.writerGetterName(topLevelName),
                            "()",
                        ],
                        () => {
                            this.emitLine(
                                "if (",
                                writerName,
                                " == null) ",
                                this.methodName(
                                    "instantiate",
                                    "Mapper",
                                    topLevelName,
                                ),
                                "();",
                            );
                            this.emitLine("return ", writerName, ";");
                        },
                    );
                },
            );
        });
        this.finishFile();
    }

    protected emitSourceStructure(): void {
        this.emitConverterClass();
        super.emitSourceStructure();
    }
}
