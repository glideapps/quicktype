import {
    ConvenienceRenderer,
    type ForbiddenWordsInfo,
} from "../../ConvenienceRenderer.js";
import type { Name, Namer } from "../../Naming.js";
import type { RenderContext } from "../../Renderer.js";
import type { OptionValues } from "../../RendererOptions/index.js";
import { type Sourcelike, modifySource } from "../../Source.js";
import type { CommentOptions } from "../../support/Comments.js";
import { snakeCase } from "../../support/Strings.js";
import { defined, panic } from "../../support/Support.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import {
    ClassType,
    type EnumType,
    type Type,
    UnionType,
    discriminatedUnionForType,
} from "../../Type/index.js";
import {
    matchType,
    nullableFromUnion,
    removeNullFromUnion,
} from "../../Type/TypeUtils.js";

import { jsonFunctions, keywords } from "./constants.js";
import type { zigOptions } from "./language.js";
import {
    jsonNamer,
    typeNamer,
    unionMemberNamer,
    zigIdentifier,
    zigStringEscape,
} from "./utils.js";

const parseFromValueParameters =
    "(allocator: std.mem.Allocator, source: std.json.Value, options: std.json.ParseOptions)";

// `std.json` loops over the fields at compile time, and the compiler gives up
// after 1000 branches, which it reaches with 334 fields.
const maxStructFields = 300;

export class ZigRenderer extends ConvenienceRenderer {
    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<typeof zigOptions>,
    ) {
        super(targetLanguage, renderContext);
    }

    protected makeNamedTypeNamer(): Namer {
        return typeNamer;
    }

    protected namerForObjectProperty(): Namer {
        return jsonNamer;
    }

    protected makeUnionMemberNamer(): Namer {
        return unionMemberNamer;
    }

    protected makeEnumCaseNamer(): Namer {
        return jsonNamer;
    }

    protected forbiddenForObjectProperties(
        _c: ClassType,
        _className: Name,
    ): ForbiddenWordsInfo {
        return { names: [...jsonFunctions], includeGlobalForbidden: false };
    }

    protected forbiddenForUnionMembers(
        _u: UnionType,
        _unionName: Name,
    ): ForbiddenWordsInfo {
        return { names: [...keywords], includeGlobalForbidden: false };
    }

    protected forbiddenForEnumCases(
        _e: EnumType,
        _enumName: Name,
    ): ForbiddenWordsInfo {
        return { names: [...jsonFunctions], includeGlobalForbidden: false };
    }

    protected get commentLineStart(): string {
        return "/// ";
    }

    protected get plainCommentLineStart(): string {
        return "// ";
    }

    protected emitCommentLines(
        lines: Sourcelike[],
        options?: CommentOptions,
    ): void {
        super.emitCommentLines(
            lines.map((line) =>
                // Zig doesn't allow control characters in comments, not even
                // tabs, and `zig fmt` removes spaces at the end of a line.
                this.sourcelikeToString(line)
                    .replace(/\p{Control}/gu, " ")
                    .trimEnd(),
            ),
            options,
        );
    }

    // Slices and maps are pointers.
    protected isImplicitCycleBreaker(t: Type): boolean {
        return t.kind === "array" || t.kind === "map";
    }

    protected canBreakCycles(t: Type): boolean {
        return (
            t instanceof ClassType ||
            (t instanceof UnionType && nullableFromUnion(t) === null)
        );
    }

    private zigType(t: Type, breakCycles = false): Sourcelike {
        const pointer =
            breakCycles && this.isCycleBreakerType(t) ? "*const " : "";
        return matchType<Sourcelike>(
            t,
            (_anyType) => "std.json.Value",
            (_nullType) => "std.json.Value",
            (_boolType) => "bool",
            (_integerType) => "i64",
            (_doubleType) => "f64",
            (_stringType) => "[]const u8",
            (arrayType) => ["[]const ", this.zigType(arrayType.items)],
            (classType) => [pointer, this.nameForNamedType(classType)],
            (mapType) => [
                "std.json.ArrayHashMap(",
                this.zigType(mapType.values),
                ")",
            ],
            (enumType) => this.nameForNamedType(enumType),
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null) {
                    return ["?", this.zigType(nullable, breakCycles)];
                }

                const [hasNull] = removeNullFromUnion(unionType);
                return [
                    hasNull === null ? "" : "?",
                    pointer,
                    this.nameForNamedType(unionType),
                ];
            },
        );
    }

    private isNullable(t: Type): boolean {
        return t instanceof UnionType && removeNullFromUnion(t)[0] !== null;
    }

    /** `line` includes the opening brace. */
    private emitBlock(line: Sourcelike, f: () => void, close = "}"): void {
        this.emitLine(line);
        this.indent(f);
        this.emitLine(close);
    }

    private emitParseFromValue(
        type: Sourcelike,
        prefix: Sourcelike,
        suffix: string,
    ): void {
        this.emitLine(
            prefix,
            "try std.json.innerParseFromValue(",
            type,
            ", allocator, source, options)",
            suffix,
        );
    }

    private emitJsonFunctions(
        parameters: string,
        emitParse: () => void,
        emitStringify: () => void,
    ): void {
        this.ensureBlankLine();
        this.emitBlock(
            "pub fn jsonParse(allocator: std.mem.Allocator, source: anytype, options: std.json.ParseOptions) !@This() {",
            () => {
                this.emitLine(
                    "const value = try std.json.innerParse(std.json.Value, allocator, source, options);",
                );
                this.emitLine(
                    "return jsonParseFromValue(allocator, value, options);",
                );
            },
        );
        this.ensureBlankLine();
        this.emitBlock(
            [
                "pub fn jsonParseFromValue",
                parameters,
                " std.json.ParseFromValueError!@This() {",
            ],
            emitParse,
        );
        this.ensureBlankLine();
        this.emitBlock(
            "pub fn jsonStringify(self: @This(), jws: anytype) !void {",
            emitStringify,
        );
    }

    /**
     * Whether `std.json` can't handle the struct by itself, because we could
     * not give all fields the names that they have in JSON, or because there
     * are too many of them.
     */
    private needsJsonFunctions(c: ClassType): boolean {
        let result = c.getProperties().size > maxStructFields;
        this.forEachClassProperty(c, "none", (name, jsonName) => {
            result ||= this.sourcelikeToString(name) !== jsonName;
        });
        return result;
    }

    private renamedCases(e: EnumType): Map<string, string> {
        const result = new Map<string, string>();
        this.forEachEnumCase(e, "none", (name, jsonName) => {
            const tag = this.sourcelikeToString(name);
            if (tag !== jsonName) result.set(tag, jsonName);
        });
        return result;
    }

    private identifier(name: Name): string {
        return zigIdentifier(this.sourcelikeToString(name));
    }

    private emitStruct(c: ClassType, className: Name): void {
        this.emitDescription(this.descriptionForType(c));
        if (c.getProperties().size === 0) {
            this.emitLine("pub const ", className, " = struct {};");
            return;
        }

        this.emitBlock(
            ["pub const ", className, " = struct {"],
            () => {
                this.forEachClassProperty(c, "none", (name, jsonName, p) => {
                    this.emitDescription(
                        this.descriptionForClassProperty(c, jsonName),
                    );
                    this.emitLine(
                        this.identifier(name),
                        ": ",
                        p.isOptional && !this.isNullable(p.type) ? "?" : "",
                        this.zigType(p.type, true),
                        p.isOptional ? " = null," : ",",
                    );
                });
                if (!this._options.justTypes && this.needsJsonFunctions(c)) {
                    this.emitJsonFunctions(
                        parseFromValueParameters,
                        () => this.emitParseStruct(c),
                        () => this.emitStringifyStruct(c),
                    );
                }
            },
            "};",
        );
    }

    private emitParseStruct(c: ClassType): void {
        this.emitLine("if (source != .object) return error.UnexpectedToken;");
        this.emitBlock(
            "return .{",
            () =>
                this.forEachClassProperty(c, "none", (name, jsonName, p) =>
                    this.emitLine(
                        ".",
                        this.identifier(name),
                        ' = if (source.object.get("',
                        zigStringEscape(jsonName),
                        '")) |value| try std.json.innerParseFromValue(',
                        p.isOptional && !this.isNullable(p.type) ? "?" : "",
                        this.zigType(p.type, true),
                        ", allocator, value, options) else ",
                        p.isOptional ? "null," : "return error.MissingField,",
                    ),
                ),
            "};",
        );
    }

    private emitStringifyStruct(c: ClassType): void {
        this.emitLine("try jws.beginObject();");
        this.forEachClassProperty(c, "none", (name, jsonName, p) => {
            const field = ["self.", this.identifier(name)];
            const emit = (): void => {
                this.emitLine(
                    'try jws.objectField("',
                    zigStringEscape(jsonName),
                    '");',
                );
                this.emitLine("try jws.write(", field, ");");
            };
            if (p.isOptional || this.isNullable(p.type)) {
                this.emitBlock(
                    [
                        "if (",
                        field,
                        " != null or jws.options.emit_null_optional_fields) {",
                    ],
                    emit,
                );
            } else {
                emit();
            }
        });
        this.emitLine("try jws.endObject();");
    }

    private emitEnum(e: EnumType, enumName: Name): void {
        this.emitDescription(this.descriptionForType(e));
        this.emitBlock(
            ["pub const ", enumName, " = enum {"],
            () => {
                this.forEachEnumCase(e, "none", (name) => {
                    const tag = this.identifier(name);
                    // A plain `_` makes the enum accept any number.
                    this.emitLine(tag === "_" ? '@"_"' : tag, ",");
                });
                const renamed = this.renamedCases(e);
                if (this._options.justTypes || renamed.size === 0) return;
                this.emitJsonFunctions(
                    "(_: std.mem.Allocator, source: std.json.Value, _: std.json.ParseOptions)",
                    () => this.emitParseEnum(e, renamed),
                    () =>
                        this.emitBlock(
                            "try jws.write(switch (self) {",
                            () => {
                                for (const [tag, jsonName] of renamed) {
                                    this.emitLine(
                                        ".",
                                        zigIdentifier(tag),
                                        ' => "',
                                        zigStringEscape(jsonName),
                                        '",',
                                    );
                                }

                                if (renamed.size < e.cases.size) {
                                    this.emitLine("else => @tagName(self),");
                                }
                            },
                            "});",
                        ),
                );
            },
            "};",
        );
    }

    private emitParseEnum(
        e: EnumType,
        renamed: ReadonlyMap<string, string>,
    ): void {
        this.emitLine("if (source != .string) return error.UnexpectedToken;");
        for (const [tag, jsonName] of renamed) {
            this.emitLine(
                'if (std.mem.eql(u8, source.string, "',
                zigStringEscape(jsonName),
                '")) return .',
                zigIdentifier(tag),
                ";",
            );
        }

        if (renamed.size === e.cases.size) {
            this.emitLine("return error.InvalidEnumTag;");
            return;
        }

        this.emitLine(
            "const tag = std.meta.stringToEnum(@This(), source.string) orelse return error.InvalidEnumTag;",
        );
        this.emitBlock(
            "return switch (tag) {",
            () => {
                this.emitLine(
                    Array.from(
                        renamed.keys(),
                        (tag) => `.${zigIdentifier(tag)}`,
                    ).join(", "),
                    " => error.InvalidEnumTag,",
                );
                this.emitLine("else => tag,");
            },
            "};",
        );
    }

    private emitUnion(u: UnionType, unionName: Name): void {
        this.emitDescription(this.descriptionForType(u));
        const [, members] = removeNullFromUnion(u);
        this.emitBlock(
            ["pub const ", unionName, " = union(enum) {"],
            () => {
                this.forEachUnionMember(u, members, "none", null, (name, t) =>
                    this.emitLine(name, ": ", this.zigType(t, true), ","),
                );
                if (this._options.justTypes) return;
                this.emitJsonFunctions(
                    parseFromValueParameters,
                    () => this.emitParseUnion(u, members),
                    () =>
                        this.emitBlock("switch (self) {", () =>
                            this.emitLine(
                                "inline else => |value| try jws.write(value),",
                            ),
                        ),
                );
            },
            "};",
        );
    }

    private emitParseUnion(u: UnionType, members: ReadonlySet<Type>): void {
        const discriminated = discriminatedUnionForType(u);
        if (discriminated !== undefined) {
            const { property, values } = discriminated;
            this.emitLine(
                "if (source != .object) return error.UnexpectedToken;",
            );
            this.emitLine(
                'const tag = source.object.get("',
                zigStringEscape(property),
                '") orelse return error.MissingField;',
            );
            this.emitLine("if (tag != .string) return error.UnexpectedToken;");
            this.forEachUnionMember(u, members, "none", null, (name, t) =>
                this.emitParseFromValue(
                    this.zigType(t, true),
                    [
                        'if (std.mem.eql(u8, tag.string, "',
                        zigStringEscape(defined(values.get(t as ClassType))),
                        '")) return .{ .',
                        name,
                        " = ",
                    ],
                    " };",
                ),
            );
            this.emitLine("return error.InvalidEnumTag;");
            return;
        }

        const hasInteger = u.findMember("integer") !== undefined;
        const tagsForMember = (t: Type): string => {
            switch (t.kind) {
                case "bool":
                    return ".bool";
                case "integer":
                    return u.findMember("double") === undefined
                        ? ".integer, .float, .number_string"
                        : ".integer";
                case "double":
                    return hasInteger
                        ? ".float, .number_string"
                        : ".integer, .float, .number_string";
                case "array":
                    return ".array";
                case "class":
                case "map":
                    return ".object";
                case "enum":
                case "string":
                    return ".string";
                default:
                    return panic(`Unexpected union member ${t.kind}`);
            }
        };

        this.emitBlock(
            "return switch (source) {",
            () => {
                this.forEachUnionMember(u, members, "none", null, (name, t) =>
                    this.emitParseFromValue(
                        this.zigType(t, true),
                        [tagsForMember(t), " => .{ .", name, " = "],
                        " },",
                    ),
                );
                this.emitLine("else => error.UnexpectedToken,");
            },
            "};",
        );
    }

    /** Whether the types mention the standard library. */
    private get needsStd(): boolean {
        for (const t of this.typeGraph.allTypesUnordered()) {
            if (t.kind === "any" || t.kind === "null" || t.kind === "map") {
                return true;
            }
        }

        if (this._options.justTypes) return false;
        let result = this.haveNamedUnions;
        this.forEachObject("none", (c: ClassType) => {
            result ||= this.needsJsonFunctions(c);
        });
        this.forEachEnum("none", (e) => {
            result ||= this.renamedCases(e).size > 0;
        });
        return result;
    }

    private emitUsage(): void {
        this.emitUsageGuide(
            this.topLevelExamples((_t, name) => {
                const variable = modifySource(snakeCase, name);
                return [
                    [
                        "const ",
                        variable,
                        " = try std.json.parseFromSlice(",
                        name,
                        ", allocator, json, .{ .ignore_unknown_fields = true });",
                    ],
                    ["defer ", variable, ".deinit();"],
                    [
                        "const text = try std.json.Stringify.valueAlloc(allocator, ",
                        variable,
                        ".value, .{});",
                    ],
                ];
            }),
        );
    }

    protected emitSourceStructure(): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
        } else if (!this._options.justTypes) {
            this.emitUsage();
        }

        this.ensureBlankLine();
        if (this.needsStd) {
            this.emitLine('const std = @import("std");');
        }

        this.forEachTopLevel(
            "leading",
            (t, name) => {
                this.emitDescription(this.descriptionForType(t));
                this.emitLine("pub const ", name, " = ", this.zigType(t), ";");
            },
            (t) => this.namedTypeToNameForTopLevel(t) === undefined,
        );

        this.forEachNamedType(
            "leading-and-interposing",
            (c: ClassType, name: Name) => this.emitStruct(c, name),
            (e, name) => this.emitEnum(e, name),
            (u, name) => this.emitUnion(u, name),
        );
    }
}
