import { arrayIntercalate } from "collection-utils";

import {
    minMaxItemsForType,
    minMaxLengthForType,
    minMaxValueForType,
    patternForType,
} from "../../attributes/Constraints.js";
import { ConvenienceRenderer } from "../../ConvenienceRenderer.js";
import { type Name, type Namer, funPrefixNamer } from "../../Naming.js";
import type { BlankLineConfig, RenderContext } from "../../Renderer.js";
import type { OptionValues } from "../../RendererOptions/index.js";
import { type Sourcelike, modifySource } from "../../Source.js";
import { acronymStyle } from "../../support/Acronyms.js";
import { ConvertersOptions } from "../../support/Converters.js";
import {
    allLowerWordStyle,
    camelCase,
    capitalize,
    combineWords,
    firstUpperWordStyle,
    splitIntoWords,
    utf16StringEscape,
} from "../../support/Strings.js";
import { panic } from "../../support/Support.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import type {
    ClassProperty,
    ClassType,
    ObjectType,
    Type,
} from "../../Type/index.js";
import {
    directlyReachableSingleNamedType,
    matchType,
} from "../../Type/TypeUtils.js";

import type { javaScriptOptions } from "./language.js";
import { isES3IdentifierStart } from "./unicodeMaps.js";
import { legalizeName } from "./utils.js";

export interface JavaScriptTypeAnnotations {
    any: string;
    anyArray: string;
    anyMap: string;
    boolean: string;
    never: string;
    string: string;
    stringArray: string;
}

const identityNamingFunction = funPrefixNamer("properties", (s) => s);

export class JavaScriptRenderer extends ConvenienceRenderer {
    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _jsOptions: OptionValues<typeof javaScriptOptions>,
    ) {
        super(targetLanguage, renderContext);
    }

    protected nameStyle(original: string, upper: boolean): string {
        const acronyms = acronymStyle(this._jsOptions.acronymStyle);
        const words = splitIntoWords(original);
        return combineWords(
            words,
            legalizeName,
            upper ? firstUpperWordStyle : allLowerWordStyle,
            firstUpperWordStyle,
            upper ? (s): string => capitalize(acronyms(s)) : allLowerWordStyle,
            acronyms,
            "",
            isES3IdentifierStart,
        );
    }

    protected makeNamedTypeNamer(): Namer {
        return funPrefixNamer("types", (s) => this.nameStyle(s, true));
    }

    protected namerForObjectProperty(): Namer {
        return identityNamingFunction;
    }

    protected makeUnionMemberNamer(): null {
        return null;
    }

    protected makeEnumCaseNamer(): Namer {
        return funPrefixNamer("enum-cases", (s) => this.nameStyle(s, true));
    }

    protected namedTypeToNameForTopLevel(type: Type): Type | undefined {
        if (type.kind === "array") {
            return undefined;
        }

        return directlyReachableSingleNamedType(type);
    }

    protected makeNameForProperty(
        c: ClassType,
        className: Name,
        p: ClassProperty,
        jsonName: string,
        _assignedName: string | undefined,
    ): Name | undefined {
        // Ignore the assigned name
        return super.makeNameForProperty(c, className, p, jsonName, undefined);
    }

    protected emitDescriptionBlock(lines: Sourcelike[]): void {
        this.emitCommentLines(lines, {
            lineStart: " * ",
            beforeComment: "/**",
            afterComment: " */",
        });
    }

    private readonly usedTypeMapHelpers = new Set<string>();

    protected typeMapHelper(name: string): string {
        this.usedTypeMapHelpers.add(name);
        return name;
    }

    protected typeMapTypeFor(t: Type): Sourcelike {
        if (["class", "object", "enum"].includes(t.kind)) {
            return [
                `${this.typeMapHelper("r")}("`,
                this.nameForNamedType(t),
                '")',
            ];
        }

        return matchType<Sourcelike>(
            t,
            (_anyType) => '"any"',
            (_nullType) => "null",
            (_boolType) => "true",
            (integerType) =>
                this.typeMapNumber(
                    integerType,
                    `${this.typeMapHelper("i")}(0)`,
                ),
            (doubleType) => this.typeMapNumber(doubleType, "3.14"),
            (stringType) => this.typeMapString(stringType),
            (arrayType) => {
                const [min, max] = minMaxItemsForType(arrayType) ?? [];
                const suffix =
                    min === undefined && max === undefined
                        ? ")"
                        : `, ${min ?? "undefined"}, ${max ?? "undefined"})`;
                return [
                    `${this.typeMapHelper("a")}(`,
                    this.typeMapTypeFor(arrayType.items),
                    suffix,
                ];
            },
            (_classType) => panic("We handled this above"),
            (mapType) => [
                `${this.typeMapHelper("m")}(`,
                this.typeMapTypeFor(mapType.values),
                ")",
            ],
            (_enumType) => panic("We handled this above"),
            (unionType) => {
                const children = Array.from(unionType.getChildren()).map(
                    (type: Type) => this.typeMapTypeFor(type),
                );
                return [
                    `${this.typeMapHelper("u")}(`,
                    ...arrayIntercalate(", ", children),
                    ")",
                ];
            },
            (transformedStringType) => {
                if (transformedStringType.kind === "date-time") {
                    return "Date";
                }
                if (transformedStringType.kind === "uuid")
                    return '{ uuid: "" }';

                return '""';
            },
        );
    }

    private typeMapString(t: Type): Sourcelike {
        const pattern = patternForType(t);
        const type =
            pattern === undefined
                ? '""'
                : `${this.typeMapHelper("p")}(${JSON.stringify(pattern)})`;
        const [min, max] = minMaxLengthForType(t) ?? [];
        return min === undefined && max === undefined
            ? type
            : `${this.typeMapHelper("s")}(${type}, ${min ?? "undefined"}, ${max ?? "undefined"})`;
    }

    private typeMapNumber(t: Type, example: string): Sourcelike {
        const [min, max] = minMaxValueForType(t) ?? [];
        return min === undefined && max === undefined
            ? example
            : `${this.typeMapHelper("n")}(${example}, ${min ?? "undefined"}, ${max ?? "undefined"})`;
    }

    private typeMapTypeForProperty(p: ClassProperty): Sourcelike {
        const typeMap = this.typeMapTypeFor(p.type);
        if (!p.isOptional) {
            return typeMap;
        }

        return [`${this.typeMapHelper("u")}(undefined, `, typeMap, ")"];
    }

    protected emitBlock(
        source: Sourcelike,
        end: Sourcelike,
        emit: () => void,
    ): void {
        this.emitLine(source, "{");
        this.indent(emit);
        this.emitLine("}", end);
    }

    protected shouldEmitTypeMapEntry(_t: ObjectType): boolean {
        return true;
    }

    private emitTypeMap(): void {
        const { any: anyAnnotation } = this.typeAnnotations;

        this.emitBlock(`const typeMap${anyAnnotation} = `, ";", () => {
            this.forEachObject("none", (t: ObjectType, name: Name) => {
                if (!this.shouldEmitTypeMapEntry(t)) return;

                const additionalProperties = t.getAdditionalProperties();
                const additional =
                    additionalProperties !== undefined
                        ? this.typeMapTypeFor(additionalProperties)
                        : "false";
                this.emitLine('"', name, `": ${this.typeMapHelper("o")}([`);
                this.indent(() => {
                    this.forEachClassProperty(
                        t,
                        "none",
                        (propName, jsonName, property) => {
                            this.emitLine(
                                '{ json: "',
                                utf16StringEscape(jsonName),
                                '", js: "',
                                modifySource(utf16StringEscape, propName),
                                '", typ: ',
                                this.typeMapTypeForProperty(property),
                                " },",
                            );
                        },
                    );
                });
                this.emitLine("], ", additional, "),");
            });
            this.forEachEnum("none", (e, name) => {
                this.emitLine('"', name, '": [');
                this.indent(() => {
                    this.forEachEnumCase(e, "none", (_caseName, jsonName) => {
                        this.emitLine(`"${utf16StringEscape(jsonName)}",`);
                    });
                });
                this.emitLine("],");
            });
        });
    }

    protected deserializerFunctionName(name: Name): Sourcelike {
        return ["to", name];
    }

    protected deserializerFunctionLine(_t: Type, name: Name): Sourcelike {
        return ["function ", this.deserializerFunctionName(name), "(json)"];
    }

    protected serializerFunctionName(name: Name): Sourcelike {
        const camelCaseName = modifySource(camelCase, name);
        return [camelCaseName, "ToJson"];
    }

    protected serializerFunctionLine(_t: Type, name: Name): Sourcelike {
        return ["function ", this.serializerFunctionName(name), "(value)"];
    }

    protected get moduleLine(): string | undefined {
        return undefined;
    }

    protected get castFunctionLines(): [string, string] {
        return ["function cast(val, typ)", "function uncast(val, typ)"];
    }

    protected get typeAnnotations(): JavaScriptTypeAnnotations {
        return {
            any: "",
            anyArray: "",
            anyMap: "",
            string: "",
            stringArray: "",
            boolean: "",
            never: "",
        };
    }

    /** The expression a deserializer returns when runtime typechecks
     * are disabled.  Subclasses can wrap it in a cast to the target
     * type if `parsedJson`'s type isn't assignable to it. */
    protected uncheckedParsedJson(
        _t: Type,
        parsedJson: Sourcelike,
    ): Sourcelike {
        return parsedJson;
    }

    protected emitConvertModuleBody(): void {
        const converter = (t: Type, name: Name): void => {
            const typeMap = this.typeMapTypeFor(t);
            this.emitBlock(
                [this.deserializerFunctionLine(t, name), " "],
                "",
                () => {
                    const parsedJson =
                        this._jsOptions.rawType === "json"
                            ? "JSON.parse(json)"
                            : "json";
                    if (!this._jsOptions.runtimeTypecheck) {
                        this.emitLine(
                            "return ",
                            this.uncheckedParsedJson(t, parsedJson),
                            ";",
                        );
                    } else {
                        this.emitLine(
                            "return cast(",
                            parsedJson,
                            ", ",
                            typeMap,
                            ");",
                        );
                    }
                },
            );
            this.ensureBlankLine();

            this.emitBlock(
                [this.serializerFunctionLine(t, name), " "],
                "",
                () => {
                    if (this._jsOptions.rawType === "json") {
                        if (!this._jsOptions.runtimeTypecheck) {
                            this.emitLine("return JSON.stringify(value);");
                        } else {
                            this.emitLine(
                                "return JSON.stringify(uncast(value, ",
                                typeMap,
                                "), null, 2);",
                            );
                        }
                    } else if (!this._jsOptions.runtimeTypecheck) {
                        this.emitLine("return value;");
                    } else {
                        this.emitLine("return uncast(value, ", typeMap, ");");
                    }
                },
            );
        };

        this.forEachConvertedType("interposing", converter);
    }

    private forEachConvertedType(
        blankLocations: BlankLineConfig,
        f: (t: Type, name: Name) => void,
    ): void {
        if (this._jsOptions.converters !== ConvertersOptions.AllObjects) {
            this.forEachTopLevel(blankLocations, f);
            return;
        }

        // Top levels that aren't objects, such as arrays, need converters,
        // too.  A map of objects can share its name with the object type.
        const names = new Set<Name>();
        this.forEachTopLevel(
            blankLocations,
            (t, name) => {
                names.add(name);
                f(t, name);
            },
            (t) => t.kind !== "class" && t.kind !== "object",
        );
        this.forEachObject(blankLocations, (t: ObjectType, name: Name) => {
            if (!names.has(name)) f(t, name);
        });
    }

    protected emitConvertModuleHelpers(): void {
        if (this._jsOptions.runtimeTypecheck) {
            const {
                any: anyAnnotation,
                anyArray: anyArrayAnnotation,
                anyMap: anyMapAnnotation,
                string: stringAnnotation,
                stringArray: stringArrayAnnotation,
                never: neverAnnotation,
            } = this.typeAnnotations;
            const hasUUID = Array.from(this.typeGraph.allTypesUnordered()).some(
                (t) => t.kind === "uuid",
            );
            const hasArrayConstraints = Array.from(
                this.typeGraph.allTypesUnordered(),
            ).some((t) => minMaxItemsForType(t) !== undefined);
            this.ensureBlankLine();
            this.emitMultiline(`function invalidValue(typ${anyAnnotation}, val${anyAnnotation}, key${anyAnnotation}, parent${anyAnnotation} = '')${neverAnnotation} {
    const prettyTyp = prettyTypeName(typ);
    const parentText = parent ? \` on \${parent}\` : '';
    const keyText = key ? \` for key "\${key}"\` : '';
    throw Error(\`Invalid value\${keyText}\${parentText}. Expected \${prettyTyp} but got \${JSON.stringify(val)}\`);
}

function prettyTypeName(typ${anyAnnotation})${stringAnnotation} {
    if (typ === null) return "null";
    if (Array.isArray(typ)) {
        if (typ.length === 2 && typ[0] === undefined) {
            return \`an optional \${prettyTypeName(typ[1])}\`;
        } else {
            return \`one of [\${typ.map(a => { return prettyTypeName(a); }).join(", ")}]\`;
        }
    } else if (typeof typ === "object" && typ.literal !== undefined) {
        return typ.literal;
    } else {
        return typeof typ;
    }
}

function jsonToJSProps(typ${anyAnnotation})${anyAnnotation} {
    if (typ.jsonToJS === undefined) {
        const map${anyAnnotation} = Object.create(null);
        typ.props.forEach((p${anyAnnotation}) => map[p.json] = { key: p.js, typ: p.typ });
        typ.jsonToJS = map;
    }
    return typ.jsonToJS;
}

function jsToJSONProps(typ${anyAnnotation})${anyAnnotation} {
    if (typ.jsToJSON === undefined) {
        const map${anyAnnotation} = Object.create(null);
        typ.props.forEach((p${anyAnnotation}) => map[p.js] = { key: p.json, typ: p.typ });
        typ.jsToJSON = map;
    }
    return typ.jsToJSON;
}

function transform(val${anyAnnotation}, typ${anyAnnotation}, getProps${anyAnnotation}, key${anyAnnotation} = '', parent${anyAnnotation} = '')${anyAnnotation} {
    function transformPrimitive(typ${stringAnnotation}, val${anyAnnotation})${anyAnnotation} {
        if (typeof typ === typeof val) return val;
        return invalidValue(typ, val, key, parent);
    }

    function transformUnion(typs${anyArrayAnnotation}, val${anyAnnotation})${anyAnnotation} {
        // val must validate against one typ in typs
        const l = typs.length;
        for (let i = 0; i < l; i++) {
            const typ = typs[i];
            try {
                return transform(val, typ, getProps);
            } catch (_) {}
        }
        return invalidValue(typs, val, key, parent);
    }

    function transformEnum(cases${stringArrayAnnotation}, val${anyAnnotation})${anyAnnotation} {
        if (cases.indexOf(val) !== -1) return val;
        return invalidValue(cases.map(a => { return l(a); }), val, key, parent);
    }

    function transformArray(typ${anyAnnotation}, val${anyAnnotation})${anyAnnotation} {
        // val must be an array with no invalid elements
        if (!Array.isArray(val)) return invalidValue(l("array"), val, key, parent);
${hasArrayConstraints ? '        if ((typ.min !== undefined && val.length < typ.min) || (typ.max !== undefined && val.length > typ.max)) return invalidValue(l("array"), val, key, parent);' : ""}
        return val.map(el => transform(el, typ${hasArrayConstraints ? ".arrayItems" : ""}, getProps));
    }

    function transformDate(val${anyAnnotation})${anyAnnotation} {
        if (val === null) {
            return null;
        }
        const d = new Date(val);
        if (isNaN(d.valueOf())) {
            return invalidValue(l("Date"), val, key, parent);
        }
        return d;
    }

    function setProperty(obj${anyAnnotation}, key${stringAnnotation}, value${anyAnnotation}) {
        if (key === "__proto__") {
            // Assigning to __proto__ would set the prototype instead
            Object.defineProperty(obj, key, { value, configurable: true, enumerable: true, writable: true });
        } else {
            obj[key] = value;
        }
    }

    function transformObject(props${anyMapAnnotation}, additional${anyAnnotation}, val${anyAnnotation})${anyAnnotation} {
        if (val === null || typeof val !== "object" || Array.isArray(val) || val instanceof Date) {
            return invalidValue(l(ref || "object"), val, key, parent);
        }
        const result${anyAnnotation} = {};
        Object.getOwnPropertyNames(props).forEach(key => {
            const prop = props[key];
            const v = Object.prototype.hasOwnProperty.call(val, key) ? val[key] : undefined;
            setProperty(result, prop.key, transform(v, prop.typ, getProps, key, ref));
        });
        Object.getOwnPropertyNames(val).forEach(key => {
            if (!Object.prototype.hasOwnProperty.call(props, key)) {
                setProperty(result, key, ${
                    this._jsOptions.runtimeTypecheckIgnoreUnknownProperties
                        ? "val[key]"
                        : "transform(val[key], additional, getProps, key, ref)"
                });
            }
        });
        return result;
    }

    if (typ === "any") return val;
    if (typ === null) {
        if (val === null) return val;
        return invalidValue(typ, val, key, parent);
    }
    if (typ === false) return invalidValue(typ, val, key, parent);
    let ref${anyAnnotation} = undefined;
    while (typeof typ === "object" && typ.ref !== undefined) {
        ref = typ.ref;
        typ = typeMap[typ.ref];
    }
    if (Array.isArray(typ)) return transformEnum(typ, val);
    if (typeof typ === "object") {
        return ${hasUUID ? 'typ.hasOwnProperty("uuid")         ? typeof val === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val) ? val : invalidValue(typ, val, key, parent)\n            : ' : ""}typ.hasOwnProperty("pattern")      ? typeof val === "string" && new RegExp(typ.pattern).test(val) ? val : invalidValue(typ, val, key, parent)
            : typ.hasOwnProperty("string")       ? typeof val === "string" && (typ.min === undefined || Array.from(val).length >= typ.min) && (typ.max === undefined || Array.from(val).length <= typ.max) ? transform(val, typ.string, getProps, key, parent) : invalidValue(typ, val, key, parent)
            : typ.hasOwnProperty("number")       ? typeof val === "number" && (typ.min === undefined || val >= typ.min) && (typ.max === undefined || val <= typ.max) ? transform(val, typ.number, getProps, key, parent) : invalidValue(typ, val, key, parent)
            : typ.hasOwnProperty("integer")      ? typeof val === "number" && val % 1 === 0 ? val : invalidValue(l("integer"), val, key, parent)
            : typ.hasOwnProperty("unionMembers") ? transformUnion(typ.unionMembers, val)
            : typ.hasOwnProperty("arrayItems")    ? transformArray(${hasArrayConstraints ? "typ" : "typ.arrayItems"}, val)
            : typ.hasOwnProperty("props")         ? transformObject(getProps(typ), typ.additional, val)
            : invalidValue(typ, val, key, parent);
    }
    // Numbers can be parsed by Date but shouldn't be.
    if (typ === Date && (typeof val === "string" || val instanceof Date)) return transformDate(val);
    return transformPrimitive(typ, val);
}

${this.castFunctionLines[0]} {
    return transform(val, typ, jsonToJSProps);
}

${this.castFunctionLines[1]} {
    return transform(val, typ, jsToJSONProps);
}

function l(typ${anyAnnotation}) {
    return { literal: typ };
}`);
            // Record calls in the type map as well as the top-level converters before
            // emitting helpers, so --noUnusedLocals accepts the generated module.
            const typeMap = this.gatherSource(() => this.emitTypeMap());
            const helpers: Record<string, string> = {
                a: `function a(typ${anyAnnotation}${hasArrayConstraints ? `, min${anyAnnotation} = undefined, max${anyAnnotation} = undefined` : ""}) {
    return { arrayItems: typ${hasArrayConstraints ? ", min, max" : ""} };
}`,
                i: `function i(typ${anyAnnotation}) {
    return { integer: typ };
}`,
                p: `function p(pattern${anyAnnotation}) {
    return { pattern };
}`,
                s: `function s(typ${anyAnnotation}, min${anyAnnotation}, max${anyAnnotation}) {
    return { string: typ, min, max };
}`,
                n: `function n(typ${anyAnnotation}, min${anyAnnotation}, max${anyAnnotation}) {
    return { number: typ, min, max };
}`,
                u: `function u(...typs${anyArrayAnnotation}) {
    return { unionMembers: typs };
}`,
                o: `function o(props${anyArrayAnnotation}, additional${anyAnnotation}) {
    return { props, additional };
}`,
                m: `function m(additional${anyAnnotation}) {
    const props${anyArrayAnnotation} = [];
    return { props, additional };
}`,
                r: `function r(name${stringAnnotation}) {
    return { ref: name };
}`,
            };
            for (const [name, definition] of Object.entries(helpers)) {
                if (this.usedTypeMapHelpers.has(name)) {
                    this.ensureBlankLine();
                    this.emitMultiline(definition);
                }
            }
            this.ensureBlankLine();
            this.emitGatheredSource(typeMap);
        }
    }

    protected emitConvertModule(): void {
        this.ensureBlankLine();
        this.emitMultiline(
            `// Converts JSON ${this._jsOptions.rawType === "json" ? "strings" : "types"} to/from your types`,
        );
        if (this._jsOptions.runtimeTypecheck) {
            this.emitMultiline(
                `// and asserts the results${this._jsOptions.rawType === "json" ? " of JSON.parse" : ""} at runtime`,
            );
        }

        const moduleLine = this.moduleLine;
        if (moduleLine === undefined) {
            this.emitConvertModuleBody();
        } else {
            this.emitBlock([moduleLine, " "], "", () =>
                this.emitConvertModuleBody(),
            );
        }
    }

    protected emitTypes(): void {}

    protected usageModuleName(givenOutputFilename: string): string {
        return givenOutputFilename === "stdout"
            ? "file"
            : givenOutputFilename
                  .replace(/^.*[/\\]/, "")
                  .replace(/\.[^.]+$/, "");
    }

    protected usageImport(givenOutputFilename: string): Sourcelike {
        return [
            'const Convert = require("./',
            this.usageModuleName(givenOutputFilename),
            '");',
        ];
    }

    protected emitUsageComments(givenOutputFilename: string): void {
        this.emitUsageGuide([
            this.usageImport(givenOutputFilename),
            ...this.topLevelExamples((_t, name) => {
                const variable = modifySource(camelCase, name);
                return [
                    [
                        "const ",
                        variable,
                        " = Convert.",
                        this.deserializerFunctionName(name),
                        "(json);",
                    ],
                    [
                        "const json = Convert.",
                        this.serializerFunctionName(name),
                        "(",
                        variable,
                        ");",
                    ],
                ];
            }),
        ]);
    }

    protected emitModuleExports(): void {
        this.ensureBlankLine();

        this.emitBlock("module.exports = ", ";", () => {
            const exporter = (_: Type, name: Name): void => {
                const serializer = this.serializerFunctionName(name);
                const deserializer = this.deserializerFunctionName(name);
                this.emitLine('"', serializer, '": ', serializer, ",");
                this.emitLine('"', deserializer, '": ', deserializer, ",");
            };

            this.forEachConvertedType("none", exporter);
        });
    }

    protected emitSourceStructure(givenOutputFilename: string): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
        } else {
            this.emitUsageComments(givenOutputFilename);
        }

        this.emitTypes();

        this.emitConvertModule();

        this.emitConvertModuleHelpers();

        this.emitModuleExports();
    }
}
