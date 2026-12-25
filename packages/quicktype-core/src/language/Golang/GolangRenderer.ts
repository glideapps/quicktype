import { iterableSome, setUnionInto } from "collection-utils";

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
import { assert, defined } from "../../support/Support.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import {
    type ClassProperty,
    ClassType,
    type DiscriminatedUnion,
    type EnumType,
    type Type,
    type TypeKind,
    UnionType,
    discriminatedUnionForType,
} from "../../Type/index.js";
import {
    matchType,
    nullableFromUnion,
    removeNullFromUnion,
} from "../../Type/TypeUtils.js";

import type { goOptions } from "./language.js";
import {
    canOmitEmpty,
    compoundTypeKinds,
    isValidJSONTagName,
    isValueType,
    namingFunction,
    primitiveValueTypeKinds,
} from "./utils.js";

export class GoRenderer extends ConvenienceRenderer {
    private readonly _topLevelUnmarshalNames = new Map<Name, Name>();

    private _currentFilename: string | undefined;

    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<typeof goOptions>,
    ) {
        super(targetLanguage, renderContext);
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

    protected forbiddenForUnionMembers() {
        return {
            names:
                this._options.justTypes || this._options.justTypesAndPackage
                    ? []
                    : ["MarshalJSON", "UnmarshalJSON"],
            includeGlobalForbidden: false,
        };
    }

    protected forbiddenForObjectProperties(c: ClassType): ForbiddenWordsInfo {
        const names: string[] = [];
        if (!this._options.justTypes && !this._options.justTypesAndPackage) {
            // Go doesn't allow a field and a method with the same name.
            if (iterableSome(this.topLevels.values(), (t) => t === c)) {
                names.push("Marshal");
            }

            if (this.propertiesWithoutTag(c).length > 0) {
                names.push("MarshalJSON", "UnmarshalJSON");
            }
        }

        return { names, includeGlobalForbidden: false };
    }

    protected makeEnumCaseNamer(): Namer {
        return namingFunction;
    }

    protected get enumCasesInGlobalNamespace(): boolean {
        return true;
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
        if (!this._options.enumTypeNameSuffix) return name;

        const proposedName = name.namingFunction.nameStyle(
            name.firstProposedName(new Map()),
        );
        return new DependencyName(
            name.namingFunction,
            name.order,
            (lookup) => `${proposedName}_${lookup(enumName)}`,
        );
    }

    protected makeTopLevelDependencyNames(
        _: Type,
        topLevelName: Name,
    ): DependencyName[] {
        const unmarshalName = new DependencyName(
            namingFunction,
            topLevelName.order,
            (lookup) => `unmarshal_${lookup(topLevelName)}`,
        );
        this._topLevelUnmarshalNames.set(topLevelName, unmarshalName);
        return [unmarshalName];
    }

    /// startFile takes a file name, lowercases it, appends ".go" to it, and sets it as the current filename.
    protected startFile(basename: Sourcelike): void {
        if (this._options.multiFileOutput === false) {
            return;
        }

        assert(
            this._currentFilename === undefined,
            `Previous file wasn't finished: ${this._currentFilename}`,
        );
        this._currentFilename = `${this.sourcelikeToString(basename)}.go`;
        this.initializeEmitContextForFilename(this._currentFilename);
    }

    /// endFile pushes the current file name onto the collection of finished files and then resets the current file name. These finished files are used in index.ts to write the output.
    protected endFile(): void {
        if (this._options.multiFileOutput === false) {
            return;
        }

        this.finishFile(defined(this._currentFilename));
        this._currentFilename = undefined;
    }

    private emitBlock(line: Sourcelike, f: () => void): void {
        this.emitLine(line, " {");
        this.indent(f);
        this.emitLine("}");
    }

    private emitFunc(decl: Sourcelike, f: () => void): void {
        this.emitBlock(["func ", decl], f);
    }

    private emitStruct(name: Name, table: Sourcelike[][]): void {
        this.emitBlock(["type ", name, " struct"], () => this.emitTable(table));
    }

    private nullableGoType(t: Type, withIssues: boolean): Sourcelike {
        const goType = this.goType(t, withIssues);
        if (isValueType(t) || discriminatedUnionForType(t) !== undefined) {
            return ["*", goType];
        }

        return goType;
    }

    private propertyGoType(cp: ClassProperty): Sourcelike {
        const t = cp.type;
        if (cp.isOptional && (t.kind === "array" || t.kind === "map")) {
            return ["*", this.goType(t, true)];
        }

        if (t instanceof UnionType && nullableFromUnion(t) === null) {
            return ["*", this.goType(t, true)];
        }

        if (cp.isOptional) {
            return this.nullableGoType(t, true);
        }

        return this.goType(t, true);
    }

    private goType(t: Type, withIssues = false): Sourcelike {
        return matchType<Sourcelike>(
            t,
            (_anyType) =>
                maybeAnnotated(
                    withIssues,
                    anyTypeIssueAnnotation,
                    "interface{}",
                ),
            (_nullType) =>
                maybeAnnotated(
                    withIssues,
                    nullTypeIssueAnnotation,
                    "interface{}",
                ),
            (_boolType) => "bool",
            (_integerType) => "int64",
            (_doubleType) => "float64",
            (_stringType) => "string",
            (arrayType) => ["[]", this.goType(arrayType.items, withIssues)],
            (classType) => this.nameForNamedType(classType),
            (mapType) => {
                let valueSource: Sourcelike;
                const v = mapType.values;
                if (v instanceof UnionType && nullableFromUnion(v) === null) {
                    valueSource = ["*", this.nameForNamedType(v)];
                } else {
                    valueSource = this.goType(v, withIssues);
                }

                return ["map[string]", valueSource];
            },
            (enumType) => this.nameForNamedType(enumType),
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null)
                    return this.nullableGoType(nullable, withIssues);
                return this.nameForNamedType(unionType);
            },
            (transformedStringType) => {
                if (transformedStringType.kind === "date-time") {
                    return "time.Time";
                }

                return "string";
            },
        );
    }

    private emitTopLevel(t: Type, name: Name): void {
        this.startFile(name);

        if (
            this._options.multiFileOutput &&
            this._options.justTypes === false &&
            this._options.justTypesAndPackage === false
        ) {
            if (this.leadingComments !== undefined) {
                this.emitComments(this.leadingComments);
            } else {
                this.emitLineOnce(
                    "// Code generated from JSON Schema using quicktype. DO NOT EDIT.",
                );
                this.emitLineOnce(
                    "// To parse and unparse this JSON data, add this code to your project and do:",
                );
                this.emitLineOnce("//");
                const ref = modifySource(camelCase, name);
                this.emitLineOnce(
                    "//    ",
                    ref,
                    ", err := ",
                    defined(this._topLevelUnmarshalNames.get(name)),
                    "(bytes)",
                );
                this.emitLineOnce("//    bytes, err = ", ref, ".Marshal()");
            }
        }

        const imports =
            t instanceof ClassType
                ? this.collectClassImports(t)
                : t instanceof UnionType
                  ? this.collectUnionImports(t)
                  : this.collectTypeImports(t);
        this.emitPackageDefinitons(true, imports);

        const unmarshalName = defined(this._topLevelUnmarshalNames.get(name));
        if (this.namedTypeToNameForTopLevel(t) === undefined) {
            this.emitLine("type ", name, " ", this.goType(t));
        }

        if (this._options.justTypes || this._options.justTypesAndPackage)
            return;

        this.ensureBlankLine();
        this.emitFunc(
            [unmarshalName, "(data []byte) (", name, ", error)"],
            () => {
                this.emitLine("var r ", name);
                this.emitLine("err := json.Unmarshal(data, &r)");
                this.emitLine("return r, err");
            },
        );
        this.ensureBlankLine();
        this.emitFunc(["(r *", name, ") Marshal() ([]byte, error)"], () => {
            this.emitLine("return json.Marshal(r)");
        });
        this.endFile();
    }

    private get fieldTags(): string[] {
        return this._options.fieldTags.split(",");
    }

    // The properties that `encoding/json` can't read and write by itself,
    // because their names aren't allowed in a struct tag.
    private propertiesWithoutTag(c: ClassType): string[] {
        if (
            this._options.justTypes ||
            this._options.justTypesAndPackage ||
            !this.fieldTags.includes("json")
        ) {
            return [];
        }

        return Array.from(c.getProperties().keys()).filter(
            (jsonName) => !isValidJSONTagName(jsonName),
        );
    }

    private fieldTag(tag: string, jsonName: string, p: ClassProperty): string {
        const omitEmpty = canOmitEmpty(p, this._options.omitEmpty)
            ? ",omitempty"
            : "";
        let name = stringEscape(jsonName).replace(/`/g, "\\x60");
        if (tag === "json") {
            if (
                !isValidJSONTagName(jsonName) &&
                !this._options.justTypes &&
                !this._options.justTypesAndPackage
            ) {
                // `emitClassFunctions` takes care of this property.
                return 'json:"-"';
            }

            if (jsonName === "-" && omitEmpty === "") {
                // Without the comma this would leave out the field.
                name = "-,";
            }
        }

        return `${tag}:"${name}${omitEmpty}"`;
    }

    // Struct tags can't express some names, such as ones with commas or
    // quotes, so classes with such properties need custom functions.
    private emitClassFunctions(
        c: ClassType,
        className: Name,
        jsonNames: string[],
    ): void {
        const forEachProperty = (
            f: (name: Name, key: string, p: ClassProperty) => void,
        ): void =>
            this.forEachClassProperty(c, "none", (name, jsonName, p) => {
                if (!jsonNames.includes(jsonName)) return;
                f(name, `"${stringEscape(jsonName)}"`, p);
            });
        const returnIfError = (result: Sourcelike): void =>
            this.emitBlock("if err != nil", () =>
                this.emitLine("return ", result),
            );

        this.ensureBlankLine();
        this.emitFunc(
            ["(x *", className, ") UnmarshalJSON(data []byte) error"],
            () => {
                // This type doesn't have the functions we're defining.
                this.emitLine("type plain ", className);
                this.emitLine("err := json.Unmarshal(data, (*plain)(x))");
                returnIfError("err");
                this.emitLine("var object map[string]json.RawMessage");
                this.emitLine("err = json.Unmarshal(data, &object)");
                returnIfError("err");
                forEachProperty((name, key) => {
                    this.emitBlock(
                        ["if value, ok := object[", key, "]; ok"],
                        () => {
                            this.emitLine(
                                "err = json.Unmarshal(value, &x.",
                                name,
                                ")",
                            );
                            returnIfError("err");
                        },
                    );
                });
                this.emitLine("return nil");
            },
        );
        this.ensureBlankLine();
        this.emitFunc(
            ["(x ", className, ") MarshalJSON() ([]byte, error)"],
            () => {
                this.emitLine("type plain ", className);
                this.emitLine("data, err := json.Marshal(plain(x))");
                returnIfError("nil, err");
                this.emitLine("var object map[string]json.RawMessage");
                this.emitLine("err = json.Unmarshal(data, &object)");
                returnIfError("nil, err");
                forEachProperty((name, key, p) => {
                    const emitProperty = (): void => {
                        this.emitLine(
                            "object[",
                            key,
                            "], err = json.Marshal(x.",
                            name,
                            ")",
                        );
                        returnIfError("nil, err");
                    };
                    if (canOmitEmpty(p, this._options.omitEmpty)) {
                        this.emitBlock(
                            ["if x.", name, " != nil"],
                            emitProperty,
                        );
                    } else {
                        emitProperty();
                    }
                });
                this.emitLine("return json.Marshal(object)");
            },
        );
    }

    private emitClass(c: ClassType, className: Name): void {
        this.startFile(className);
        const columns: Sourcelike[][] = [];
        this.forEachClassProperty(c, "none", (name, jsonName, p) => {
            const description = this.descriptionForClassProperty(c, jsonName);
            const docStrings =
                description !== undefined && description.length > 0
                    ? description.map((d) => `// ${d}`)
                    : [];
            const goType = this.propertyGoType(p);

            docStrings.forEach((doc) => {
                columns.push([doc]);
            });
            const tags = this.fieldTags
                .map((tag) => this.fieldTag(tag, jsonName, p))
                .join(" ");
            columns.push([
                [name, " "],
                [goType, " "],
                ["`", tags, "`"],
            ]);
        });

        const propertiesWithoutTag = this.propertiesWithoutTag(c);
        this.emitPackageDefinitons(
            propertiesWithoutTag.length > 0,
            this.collectClassImports(c),
        );
        this.emitDescription(this.descriptionForType(c));
        this.emitStruct(className, columns);
        if (propertiesWithoutTag.length > 0) {
            this.emitClassFunctions(c, className, propertiesWithoutTag);
        }

        this.endFile();
    }

    private emitEnum(e: EnumType, enumName: Name): void {
        this.startFile(enumName);
        this.emitPackageDefinitons(true);
        this.emitDescription(this.descriptionForType(e));
        this.emitLine("type ", enumName, " string");
        this.ensureBlankLine();
        this.emitLine("const (");
        const columns: Sourcelike[][] = [];
        const cases: string[] = [];
        this.forEachEnumCase(e, "none", (name, jsonName) => {
            cases.push(this.sourcelikeToString(name));
            columns.push([
                [name, " "],
                [enumName, ' = "', stringEscape(jsonName), '"'],
            ]);
        });
        this.indent(() => this.emitTable(columns));
        this.emitLine(")");
        const type = this.sourcelikeToString(enumName);
        const allTypes = Array.from(this.typeGraph.allTypesUnordered());
        if (
            allTypes.some(
                (t) =>
                    t instanceof UnionType &&
                    nullableFromUnion(t) === null &&
                    t.getChildren().has(e),
            )
        ) {
            this.endFile();
            return;
        }
        this.ensureBlankLine();
        this.emitMultiline(`type invalid${type} string
func (x invalid${type}) Error() string { return "invalid ${type}: " + string(x) }

func (x *${type}) UnmarshalJSON(data []byte) error {
    var value string
    if err := json.Unmarshal(data, &value); err != nil { return err }
    switch ${type}(value) {
    case ${cases.join(", ")}: *x = ${type}(value); return nil
    }
    return invalid${type}(value)
}`);
        this.endFile();
    }

    private emitDiscriminatedUnionFunctions(
        u: UnionType,
        unionName: Name,
        { property, values }: DiscriminatedUnion,
    ): void {
        this.emitFunc(
            ["(x *", unionName, ") UnmarshalJSON(data []byte) error"],
            () => {
                this.emitLine("*x = ", unionName, "{}");
                this.emitLine("var object map[string]json.RawMessage");
                this.emitBlock(
                    "if err := json.Unmarshal(data, &object); err != nil",
                    () => this.emitLine("return err"),
                );
                this.emitLine("var discriminator string");
                this.emitBlock(
                    [
                        'if err := json.Unmarshal(object["',
                        stringEscape(property),
                        '"], &discriminator); err != nil',
                    ],
                    () => this.emitLine("return err"),
                );
                this.emitLine("switch discriminator {");
                values.forEach((value, o) => {
                    this.emitLine('case "', stringEscape(value), '":');
                    this.indent(() => {
                        this.emitLine(
                            "return json.Unmarshal(data, &x.",
                            this.nameForUnionMember(u, o),
                            ")",
                        );
                    });
                });
                this.emitLine("}");
                this.emitLine(
                    'return errors.New("Invalid ',
                    unionName,
                    ': " + discriminator)',
                );
            },
        );
        this.ensureBlankLine();
        this.emitFunc(
            ["(x *", unionName, ") MarshalJSON() ([]byte, error)"],
            () => {
                values.forEach((_, o) => {
                    const fieldName = this.nameForUnionMember(u, o);
                    this.emitBlock(["if x.", fieldName, " != nil"], () => {
                        this.emitLine("return json.Marshal(x.", fieldName, ")");
                    });
                });
                this.emitLine(
                    'return nil, errors.New("',
                    unionName,
                    ' must not be null")',
                );
            },
        );
    }

    private emitUnion(u: UnionType, unionName: Name): void {
        this.startFile(unionName);
        this.emitPackageDefinitons(false, this.collectUnionImports(u));
        const [hasNull, nonNulls] = removeNullFromUnion(u);
        const isNullableArg = hasNull !== null ? "true" : "false";

        const ifMember: <T, U>(
            kind: TypeKind,
            ifNotMember: U,
            f: (t: Type, fieldName: Name, goType: Sourcelike) => T,
        ) => T | U = (kind, ifNotMember, f) => {
            let maybeType = u.findMember(kind);
            if (kind === "enum" && maybeType === undefined) {
                // The helper functions treat enums and dates the same.
                maybeType = u.findMember("date-time");
            }

            if (maybeType === undefined) return ifNotMember;
            return f(
                maybeType,
                this.nameForUnionMember(u, maybeType),
                this.goType(maybeType),
            );
        };

        const maybeAssignNil = (kind: TypeKind): void => {
            ifMember(kind, undefined, (_1, fieldName, _2) => {
                this.emitLine("x.", fieldName, " = nil");
            });
        };

        const makeArgs = (
            primitiveArg: (fieldName: Sourcelike) => Sourcelike,
            compoundArg: (
                isClass: boolean,
                fieldName: Sourcelike,
            ) => Sourcelike,
        ): Sourcelike => {
            const args: Sourcelike = [];
            for (const kind of primitiveValueTypeKinds) {
                args.push(
                    ifMember(kind, "nil", (_1, fieldName, _2) =>
                        primitiveArg(fieldName),
                    ),
                    ", ",
                );
            }

            for (const kind of compoundTypeKinds) {
                args.push(
                    ifMember(kind, "false, nil", (t, fieldName, _) =>
                        compoundArg(t.kind === "class", fieldName),
                    ),
                    ", ",
                );
            }

            args.push(isNullableArg);
            return args;
        };

        const columns: Sourcelike[][] = [];
        this.forEachUnionMember(u, nonNulls, "none", null, (fieldName, t) => {
            const goType = this.nullableGoType(t, true);
            columns.push([[fieldName, " "], goType]);
        });
        this.emitDescription(this.descriptionForType(u));
        this.emitStruct(unionName, columns);

        if (this._options.justTypes || this._options.justTypesAndPackage)
            return;

        this.ensureBlankLine();
        const discriminated = discriminatedUnionForType(u);
        if (discriminated !== undefined) {
            this.emitDiscriminatedUnionFunctions(u, unionName, discriminated);
            this.endFile();
            return;
        }

        this.emitFunc(
            ["(x *", unionName, ") UnmarshalJSON(data []byte) error"],
            () => {
                for (const kind of compoundTypeKinds) {
                    maybeAssignNil(kind);
                }

                ifMember("class", undefined, (_1, _2, goType) => {
                    this.emitLine("var c ", goType);
                });
                const args = makeArgs(
                    (fn) => ["&x.", fn],
                    (isClass, fn) => (isClass ? "true, &c" : ["true, &x.", fn]),
                );
                this.emitLine(
                    "object, err := unmarshalUnion(data, ",
                    args,
                    ")",
                );
                this.emitBlock("if err != nil", () => {
                    this.emitLine("return err");
                });
                this.emitBlock("if object", () => {
                    ifMember("class", undefined, (_1, fieldName, _2) => {
                        this.emitLine("x.", fieldName, " = &c");
                    });
                });
                this.emitLine("return nil");
            },
        );
        this.ensureBlankLine();
        this.emitFunc(
            ["(x *", unionName, ") MarshalJSON() ([]byte, error)"],
            () => {
                const args = makeArgs(
                    (fn) => ["x.", fn],
                    (_, fn) => ["x.", fn, " != nil, x.", fn],
                );
                this.emitLine("return marshalUnion(", args, ")");
            },
        );
        this.endFile();
    }

    private emitSingleFileHeaderComments(): void {
        this.emitLineOnce(
            "// Code generated from JSON Schema using quicktype. DO NOT EDIT.",
        );
        this.emitLineOnce(
            "// To parse and unparse this JSON data, add this code to your project and do:",
        );
        this.forEachTopLevel("none", (_: Type, name: Name) => {
            this.emitLine("//");
            const ref = modifySource(camelCase, name);
            this.emitLine(
                "//    ",
                ref,
                ", err := ",
                defined(this._topLevelUnmarshalNames.get(name)),
                "(bytes)",
            );
            this.emitLine("//    bytes, err = ", ref, ".Marshal()");
        });
    }

    private emitPackageDefinitons(
        includeJSONEncodingImport: boolean,
        imports: Set<string> = new Set<string>(),
    ): void {
        if (!this._options.justTypes || this._options.justTypesAndPackage) {
            this.ensureBlankLine();
            const packageDeclaration = `package ${this._options.packageName}`;
            this.emitLineOnce(packageDeclaration);
            this.ensureBlankLine();
        }

        if (!this._options.justTypes && !this._options.justTypesAndPackage) {
            if (
                this.haveNamedUnions &&
                this._options.multiFileOutput === false
            ) {
                imports.add("bytes");
                imports.add("errors");
            }

            if (includeJSONEncodingImport) {
                imports.add("encoding/json");
            }
        }

        this.emitImports(imports);
    }

    private emitImports(imports: Set<string>): void {
        const sortedImports = Array.from(imports).sort((a, b) =>
            a.localeCompare(b),
        );

        if (sortedImports.length === 0) {
            return;
        }

        sortedImports.forEach((packageName) => {
            this.emitLineOnce(`import "${packageName}"`);
        });
        this.ensureBlankLine();
    }

    private emitHelperFunctions(): void {
        if (this.haveNamedUnions) {
            this.startFile("JSONSchemaSupport");
            const imports = new Set<string>();
            if (this._options.multiFileOutput) {
                imports.add("bytes");
                imports.add("errors");
            }

            this.emitPackageDefinitons(true, imports);
            this.ensureBlankLine();
            this.emitMultiline(`func unmarshalUnion(data []byte, pi **int64, pf **float64, pb **bool, ps **string, haveArray bool, pa interface{}, haveObject bool, pc interface{}, haveMap bool, pm interface{}, haveEnum bool, pe interface{}, nullable bool) (bool, error) {
	if pi != nil {
			*pi = nil
	}
	if pf != nil {
			*pf = nil
	}
	if pb != nil {
			*pb = nil
	}
	if ps != nil {
			*ps = nil
	}

	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	tok, err := dec.Token()
	if err != nil {
			return false, err
	}

	switch v := tok.(type) {
	case json.Number:
			if pi != nil {
					i, err := v.Int64()
					if err == nil {
							*pi = &i
							return false, nil
					}
			}
			if pf != nil {
					f, err := v.Float64()
					if err == nil {
							*pf = &f
							return false, nil
					}
					return false, errors.New("Unparsable number")
			}
			return false, errors.New("Union does not contain number")
	case float64:
			return false, errors.New("Decoder should not return float64")
	case bool:
			if pb != nil {
					*pb = &v
					return false, nil
			}
			return false, errors.New("Union does not contain bool")
	case string:
			if haveEnum {
					return false, json.Unmarshal(data, pe)
			}
			if ps != nil {
					*ps = &v
					return false, nil
			}
			return false, errors.New("Union does not contain string")
	case nil:
			if nullable {
					return false, nil
			}
			return false, errors.New("Union does not contain null")
	case json.Delim:
			if v == '{' {
					if haveObject {
							return true, json.Unmarshal(data, pc)
					}
					if haveMap {
							return false, json.Unmarshal(data, pm)
					}
					return false, errors.New("Union does not contain object")
			}
			if v == '[' {
					if haveArray {
							return false, json.Unmarshal(data, pa)
					}
					return false, errors.New("Union does not contain array")
			}
			return false, errors.New("Cannot handle delimiter")
	}
	return false, errors.New("Cannot unmarshal union")
}

func marshalUnion(pi *int64, pf *float64, pb *bool, ps *string, haveArray bool, pa interface{}, haveObject bool, pc interface{}, haveMap bool, pm interface{}, haveEnum bool, pe interface{}, nullable bool) ([]byte, error) {
	if pi != nil {
			return json.Marshal(*pi)
	}
	if pf != nil {
			return json.Marshal(*pf)
	}
	if pb != nil {
			return json.Marshal(*pb)
	}
	if ps != nil {
			return json.Marshal(*ps)
	}
	if haveArray {
			return json.Marshal(pa)
	}
	if haveObject {
			return json.Marshal(pc)
	}
	if haveMap {
			return json.Marshal(pm)
	}
	if haveEnum {
			return json.Marshal(pe)
	}
	if nullable {
			return json.Marshal(nil)
	}
	return nil, errors.New("Union must not be null")
}`);
            this.endFile();
        }
    }

    protected emitSourceStructure(): void {
        if (
            this._options.multiFileOutput === false &&
            this._options.justTypes === false &&
            this._options.justTypesAndPackage === false
        ) {
            if (this.leadingComments !== undefined) {
                this.emitComments(this.leadingComments);
            } else {
                this.emitSingleFileHeaderComments();
            }
            this.emitPackageDefinitons(false, this.collectAllImports());
        }

        this.forEachTopLevel(
            "leading-and-interposing",
            (t, name) => this.emitTopLevel(t, name),
            (t) =>
                !(
                    this._options.justTypes || this._options.justTypesAndPackage
                ) || this.namedTypeToNameForTopLevel(t) === undefined,
        );
        this.forEachObject(
            "leading-and-interposing",
            (c: ClassType, className: Name) => this.emitClass(c, className),
        );
        this.forEachEnum(
            "leading-and-interposing",
            (u: EnumType, enumName: Name) => this.emitEnum(u, enumName),
        );
        this.forEachUnion(
            "leading-and-interposing",
            (u: UnionType, unionName: Name) => this.emitUnion(u, unionName),
        );

        if (this._options.justTypes || this._options.justTypesAndPackage) {
            return;
        }

        this.emitHelperFunctions();
    }

    private collectAllImports(): Set<string> {
        const imports = new Set<string>();
        this.forEachTopLevel(
            "none",
            (t) => setUnionInto(imports, this.collectTypeImports(t)),
            (t) => this.namedTypeToNameForTopLevel(t) === undefined,
        );
        this.forEachObject("none", (c: ClassType) =>
            setUnionInto(imports, this.collectClassImports(c)),
        );
        this.forEachUnion("none", (u: UnionType) =>
            setUnionInto(imports, this.collectUnionImports(u)),
        );
        return imports;
    }

    // The imports needed for writing down the type `t`, not for defining it.
    private collectTypeImports(t: Type): Set<string> {
        const goType = this.sourcelikeToString(this.goType(t));
        return new Set(goType.includes("time.Time") ? ["time"] : []);
    }

    private collectClassImports(c: ClassType): Set<string> {
        const imports = new Set<string>();
        for (const p of c.getProperties().values()) {
            setUnionInto(imports, this.collectTypeImports(p.type));
        }

        return imports;
    }

    private collectUnionImports(u: UnionType): Set<string> {
        const imports = new Set<string>();
        for (const t of u.members) {
            setUnionInto(imports, this.collectTypeImports(t));
        }

        return imports;
    }
}
