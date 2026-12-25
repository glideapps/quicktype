import { ConvenienceRenderer } from "../../ConvenienceRenderer.js";
import {
    DependencyName,
    type Name,
    Namer,
    funPrefixNamer,
} from "../../Naming.js";
import type { RenderContext } from "../../Renderer.js";
import type { OptionValues } from "../../RendererOptions/index.js";
import { type Sourcelike, modifySource } from "../../Source.js";
import { snakeCase } from "../../support/Strings.js";
import { defined } from "../../support/Support.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import { type ClassType, type Type, UnionType } from "../../Type/index.js";
import {
    isNamedType,
    matchType,
    nullableFromUnion,
    removeNullFromUnion,
} from "../../Type/TypeUtils.js";

import { type HelperName, helpers } from "./helpers.js";
import type { luaOptions } from "./language.js";
import { fieldName, stringLiteral, tableKey, typeNameStyle } from "./utils.js";

const typeNamer = new Namer("types", typeNameStyle, []);
const functionNamer = new Namer("functions", (s) => s, []);
const propertyNamer = funPrefixNamer("properties", (s) => s);

interface FunctionNames {
    read: Name;
    write: Name;
}

export class LuaRenderer extends ConvenienceRenderer {
    private readonly _functionNames = new Map<Name, FunctionNames>();

    private readonly _usedHelpers = new Set<HelperName>();

    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<typeof luaOptions>,
    ) {
        super(targetLanguage, renderContext);
    }

    protected get commentLineStart(): string {
        return "-- ";
    }

    protected emitDescriptionBlock(lines: Sourcelike[]): void {
        this.emitCommentLines(
            // At the start of a line, these would begin an annotation.
            lines.map((line) =>
                typeof line === "string"
                    ? line.replace(/^(\s*)(?=[@|])/gm, "$1\\")
                    : line,
            ),
            { lineStart: "--- " },
        );
    }

    protected makeNamedTypeNamer(): Namer {
        return typeNamer;
    }

    // Tables have the same keys as the JSON.
    protected namerForObjectProperty(): Namer {
        return propertyNamer;
    }

    protected makeUnionMemberNamer(): null {
        return null;
    }

    // Enum cases are strings.
    protected makeEnumCaseNamer(): null {
        return null;
    }

    protected makeTopLevelDependencyNames(
        _t: Type,
        name: Name,
    ): DependencyName[] {
        const makeName = (suffix: string): DependencyName =>
            new DependencyName(
                functionNamer,
                name.order,
                (lookup) => `${snakeCase(lookup(name))}_${suffix}`,
            );
        const read = makeName("from_json");
        const write = makeName("to_json");
        this._functionNames.set(name, { read, write });
        return [read, write];
    }

    private isDeclared(t: Type): boolean {
        return t instanceof UnionType ? this.unionNeedsName(t) : isNamedType(t);
    }

    protected namedTypeToNameForTopLevel(t: Type): Type | undefined {
        return this.isDeclared(t) ? t : undefined;
    }

    /** The type without `nil`, even if it can be `nil`. */
    private nonNilType(t: Type): Sourcelike {
        return matchType<Sourcelike>(
            t,
            (_anyType) => "any",
            (_nullType) => "nil",
            (_boolType) => "boolean",
            (_integerType) => "integer",
            (_doubleType) => "number",
            (_stringType) => "string",
            (arrayType) => [this.itemType(arrayType.items, true), "[]"],
            (classType) => this.nameForNamedType(classType),
            (mapType) => [
                "table<string, ",
                this.itemType(mapType.values, false),
                ">",
            ],
            (enumType) => this.nameForNamedType(enumType),
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                return nullable !== null
                    ? this.nonNilType(nullable)
                    : this.nameForNamedType(unionType);
            },
        );
    }

    private luaType(t: Type): Sourcelike {
        const type = this.nonNilType(t);
        return t.isNullable && t.kind !== "null" ? [type, "?"] : type;
    }

    /**
     * The type of the items of an array or a map. A table can't hold `nil`,
     * so `null` stays the value that lua-cjson has for it.
     */
    private itemType(t: Type, needsParentheses: boolean): Sourcelike {
        if (t.kind === "null") return "lightuserdata";
        if (!t.isNullable || t.kind === "any") return this.nonNilType(t);
        const type = [this.nonNilType(t), " | lightuserdata"];
        return needsParentheses ? ["(", type, ")"] : type;
    }

    private helper(name: HelperName): string {
        for (const needed of helpers[name].needs) this.helper(needed);
        this._usedHelpers.add(name);
        return name;
    }

    private call(name: HelperName, argument: Sourcelike): Sourcelike {
        return [this.helper(name), "(", argument, ")"];
    }

    private primitive(name: string): Sourcelike {
        return this.call("primitive", stringLiteral(name));
    }

    private ref(t: Type): Sourcelike {
        return this.call("ref", ['"', this.nameForNamedType(t), '"']);
    }

    /** The expression for the function that checks and converts this type. */
    private converter(t: Type): Sourcelike {
        return matchType<Sourcelike>(
            t,
            (_anyType) => this.helper("any"),
            (_nullType) => this.helper("null"),
            (_boolType) => this.primitive("boolean"),
            (_integerType) => this.helper("integer"),
            (_doubleType) => this.primitive("number"),
            (_stringType) => this.primitive("string"),
            (arrayType) => this.call("array", this.converter(arrayType.items)),
            (classType) => this.ref(classType),
            (mapType) => this.call("map", this.converter(mapType.values)),
            (enumType) => this.ref(enumType),
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null) {
                    return this.call("nullable", this.converter(nullable));
                }

                const ref = this.ref(unionType);
                return unionType.isNullable ? this.call("nullable", ref) : ref;
            },
        );
    }

    private emitClass(c: ClassType, className: Name): void {
        this.emitDescription(this.descriptionForType(c));
        this.emitLine("---@class ", className);
        this.forEachClassProperty(c, "none", (_name, jsonName, p) => {
            this.emitDescription(this.descriptionForClassProperty(c, jsonName));
            this.emitLine(
                "---@field ",
                fieldName(jsonName),
                p.isOptional ? "? " : " ",
                p.isOptional ? this.nonNilType(p.type) : this.luaType(p.type),
            );
        });
    }

    private emitAlias(
        t: Type,
        name: Name,
        members: readonly Sourcelike[],
    ): void {
        this.emitDescription(this.descriptionForType(t));
        this.emitLine("---@alias ", name);
        for (const member of members) {
            this.emitLine("---| ", member);
        }
    }

    private unionMembers(u: UnionType): Type[] {
        const [, nonNulls] = removeNullFromUnion(u, true);
        // An empty table could be an array or an object. Arrays that come from
        // JSON are marked, so everything else is an object if it can be.
        const members = Array.from(nonNulls);
        const isArray = (t: Type): boolean => t.kind === "array";
        return [
            ...members.filter((t) => !isArray(t)),
            ...members.filter(isArray),
        ];
    }

    private emitTypes(): void {
        this.forEachNamedType(
            "leading-and-interposing",
            (c: ClassType, name: Name) => this.emitClass(c, name),
            (e, name) =>
                this.emitAlias(e, name, Array.from(e.cases, stringLiteral)),
            (u, name) =>
                this.emitAlias(
                    u,
                    name,
                    this.unionMembers(u).map((t) => this.nonNilType(t)),
                ),
        );
        this.forEachTopLevel(
            "leading-and-interposing",
            (t, name) => {
                this.emitDescription(this.descriptionForType(t));
                this.emitLine("---@alias ", name, " ", this.luaType(t));
            },
            (t) => !this.isDeclared(t),
        );
    }

    private emitTableCall(
        start: Sourcelike,
        end: string,
        emitItems: () => void,
    ): void {
        this.emitLine(start, "{");
        this.indent(emitItems);
        this.emitLine("}", end);
    }

    private emitClassConverter(c: ClassType, className: Name): void {
        const open = [
            "types.",
            className,
            " = ",
            this.helper("object"),
            '("',
            className,
            '", ',
        ];
        if (c.getProperties().size === 0) {
            this.emitLine(open, "{})");
            return;
        }

        this.emitTableCall(open, ")", () =>
            this.forEachClassProperty(c, "none", (_name, jsonName, p) => {
                const converter = this.converter(p.type);
                this.emitLine(
                    tableKey(jsonName),
                    " = ",
                    p.isOptional ? this.call("optional", converter) : converter,
                    ",",
                );
            }),
        );
    }

    private emitListConverter(
        helper: "enum" | "union",
        name: Name,
        items: readonly Sourcelike[],
    ): void {
        this.emitTableCall(
            ["types.", name, " = ", this.helper(helper), '("', name, '", '],
            ")",
            () => {
                for (const item of items) this.emitLine(item, ",");
            },
        );
    }

    private emitConverters(): void {
        this.forEachNamedType(
            "leading-and-interposing",
            (c: ClassType, name: Name) => this.emitClassConverter(c, name),
            (e, name) =>
                this.emitListConverter(
                    "enum",
                    name,
                    Array.from(e.cases, stringLiteral),
                ),
            (u, name) =>
                this.emitListConverter(
                    "union",
                    name,
                    this.unionMembers(u).map((t) => this.converter(t)),
                ),
        );
        this.forEachTopLevel(
            "leading-and-interposing",
            (t, name) =>
                this.emitLine("types.", name, " = ", this.converter(t)),
            (t) => !this.isDeclared(t),
        );
    }

    private emitFunctions(): void {
        this.forEachTopLevel("leading-and-interposing", (_t, name) => {
            const { read, write } = this.functionNames(name);
            this.emitLine("---@param json string");
            this.emitLine("---@return ", name);
            this.emitLine("function M.", read, "(json)");
            this.indent(() =>
                this.emitLine(
                    "return ",
                    this.helper("read"),
                    '("',
                    name,
                    '", json)',
                ),
            );
            this.emitLine("end");
            this.ensureBlankLine();
            this.emitLine("---@param value ", name);
            this.emitLine("---@return string");
            this.emitLine("function M.", write, "(value)");
            this.indent(() =>
                this.emitLine(
                    "return ",
                    this.helper("write"),
                    '("',
                    name,
                    '", value)',
                ),
            );
            this.emitLine("end");
        });
    }

    private functionNames(topLevelName: Name): FunctionNames {
        return defined(this._functionNames.get(topLevelName));
    }

    private emitUsage(givenOutputFilename: string): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
            return;
        }

        if (this._options.justTypes) return;

        const moduleName =
            /([A-Za-z_][\w-]*)\.lua$/.exec(givenOutputFilename)?.[1] ??
            "quicktype";
        this.emitLine(
            "-- To read and write JSON, run `luarocks install lua-cjson`, then do:",
        );
        this.emitLine("--");
        this.emitLine(`--   local quicktype = require("${moduleName}")`);
        this.forEachTopLevel("none", (_t, name) => {
            const { read, write } = this.functionNames(name);
            const variable = modifySource(snakeCase, name);
            this.emitLine(
                "--   local ",
                variable,
                " = quicktype.",
                read,
                "(json)",
            );
            this.emitLine(
                "--   local json = quicktype.",
                write,
                "(",
                variable,
                ")",
            );
        });
        if (this.hasNullItems()) {
            this.emitLine("--");
            this.emitLine(
                "-- `null` is `nil`, except in arrays and maps, where it is `quicktype.null`.",
            );
        }
    }

    private hasNullItems(): boolean {
        return Array.from(this.typeGraph.allTypesUnordered()).some(
            (t) =>
                (t.kind === "array" || t.kind === "map") &&
                Array.from(t.getChildren()).some((item) => item.isNullable),
        );
    }

    protected emitSourceStructure(givenOutputFilename: string): void {
        this.emitUsage(givenOutputFilename);
        if (this._options.justTypes) {
            this.emitTypes();
            return;
        }

        // We only know which helpers to emit after we've used them.
        const converters = this.gatherSource(() => {
            this.emitConverters();
            this.emitFunctions();
        });

        this.ensureBlankLine();
        this.emitMultiline(`local cjson = require("cjson").new()
cjson.decode_array_with_array_mt(true)
cjson.encode_number_precision(16)

local M = {}`);
        if (this.hasNullItems()) {
            this.ensureBlankLine();
            this.emitLine("M.null = cjson.null");
        }

        this.emitTypes();
        this.ensureBlankLine();
        this.emitLine("local types = {}");
        for (const name of Object.keys(helpers) as HelperName[]) {
            if (!this._usedHelpers.has(name)) continue;
            this.ensureBlankLine();
            this.emitMultiline(helpers[name].source);
        }

        this.ensureBlankLine();
        this.emitGatheredSource(converters);
        this.ensureBlankLine();
        this.emitLine("return M");
    }
}
