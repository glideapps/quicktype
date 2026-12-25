import {
    ConvenienceRenderer,
    type ForbiddenWordsInfo,
} from "../../ConvenienceRenderer.js";
import { DependencyName, type Name, type Namer } from "../../Naming.js";
import type { RenderContext } from "../../Renderer.js";
import type { OptionValues } from "../../RendererOptions/index.js";
import type { Sourcelike } from "../../Source.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import { defined, panic } from "../../support/Support.js";
import {
    matchType,
    nullableFromUnion,
    removeNullFromUnion,
} from "../../Type/TypeUtils.js";
import {
    ArrayType,
    type ClassProperty,
    ClassType,
    type DiscriminatedUnion,
    EnumType,
    MapType,
    type Type,
    UnionType,
    discriminatedUnionForType,
} from "../../Type/index.js";

import {
    forbiddenModuleNames,
    jsonValueNames,
    keywords,
    preludeNames,
    requiredFieldName,
} from "./constants.js";
import type { gleamOptions } from "./language.js";
import {
    type Doc,
    MAX_WIDTH,
    call,
    flat,
    isCollection,
    lambda,
    list,
    render,
    renderType,
    seq,
    text,
    trailingSlack,
    tuple,
    width,
} from "./pretty.js";
import {
    gleamStringEscape,
    pascalNamingFunction,
    snakeNamingFunction,
} from "./utils.js";

interface NamedTypeFunctions {
    decoder: DependencyName;
    encoder: DependencyName;
}

function stringDoc(s: string): Doc {
    return text(`"${gleamStringEscape(s)}"`);
}

/**
 * The types whose decoders run even if there is no value for `t`, because
 * `decode.field` gets the value it returns from the decoder of the field.
 */
function typesDecodedWithoutValue(t: Type): readonly Type[] {
    if (t instanceof ClassType) {
        return Array.from(t.getProperties().values()).flatMap((p) =>
            p.isOptional ? [] : [p.type],
        );
    }

    return t instanceof UnionType ? Array.from(t.members) : [];
}

/** Whether the decoder of `t` would run itself if `p` is missing. */
function isDecodedForever(t: ClassType, p: ClassProperty): boolean {
    if (p.isOptional) return false;
    const seen = new Set<Type>();
    const queue: Type[] = [p.type];
    for (;;) {
        const next = queue.pop();
        if (next === undefined) return false;
        if (next === t) return true;
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(...typesDecodedWithoutValue(next));
    }
}

export class GleamRenderer extends ConvenienceRenderer {
    private readonly _namedTypeFunctions = new Map<Name, NamedTypeFunctions>();

    private readonly _topLevelFunctions = new Map<Name, NamedTypeFunctions>();

    private _needsJsonValue = false;

    private _needsOption = false;

    private _needsDict = false;

    private _needsInt = false;

    private _needsRequiredField = false;

    /** How many values it takes to make the smallest value of a type. */
    private readonly _placeholderSizes = new Map<Type, number>();

    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<typeof gleamOptions>,
    ) {
        super(targetLanguage, renderContext);
    }

    protected makeNamedTypeNamer(): Namer {
        return pascalNamingFunction;
    }

    protected namerForObjectProperty(): Namer | null {
        return snakeNamingFunction;
    }

    protected makeUnionMemberNamer(): Namer | null {
        return pascalNamingFunction;
    }

    protected makeEnumCaseNamer(): Namer | null {
        return pascalNamingFunction;
    }

    // Gleam constructors and enum cases all share one module-level value
    // namespace, so they must be globally unique.
    protected get unionMembersInGlobalNamespace(): boolean {
        return true;
    }

    protected get enumCasesInGlobalNamespace(): boolean {
        return true;
    }

    protected forbiddenNamesForGlobalNamespace(): readonly string[] {
        return [
            ...keywords,
            ...forbiddenModuleNames,
            ...jsonValueNames,
            ...preludeNames,
            requiredFieldName,
        ];
    }

    protected forbiddenForObjectProperties(
        _c: ClassType,
        _className: Name,
    ): ForbiddenWordsInfo {
        return { names: [], includeGlobalForbidden: true };
    }

    protected forbiddenForUnionMembers(
        _u: UnionType,
        _unionName: Name,
    ): ForbiddenWordsInfo {
        return { names: [], includeGlobalForbidden: true };
    }

    protected forbiddenForEnumCases(
        _e: EnumType,
        _enumName: Name,
    ): ForbiddenWordsInfo {
        return { names: [], includeGlobalForbidden: true };
    }

    // Unlike `Vec<T>` in Rust, `decode.list(x)` evaluates `x` eagerly, so a
    // container gives no representational indirection and breaks nothing.
    protected isImplicitCycleBreaker(_t: Type): boolean {
        return false;
    }

    // Only classes and unions get an emitted decoder function that can carry a
    // `decode.recursive` guard; picking any other type (e.g. an array or map)
    // would leave a cycle with nowhere to put the guard.
    protected canBreakCycles(t: Type): boolean {
        return (
            t instanceof UnionType ||
            (t instanceof ClassType && !this.isInlinedInUnion(t))
        );
    }

    // Prefix union constructors with the union name so they read well and stay
    // globally unique (e.g. `FooString`, `FooInteger`).
    protected proposeUnionMemberName(
        u: UnionType,
        unionName: Name,
        fieldType: Type,
        lookup: (n: Name) => string,
    ): string {
        const fieldName = super.proposeUnionMemberName(
            u,
            unionName,
            fieldType,
            lookup,
        );
        return `${lookup(unionName)}_${fieldName}`;
    }

    protected makeNamedTypeDependencyNames(
        _t: Type,
        typeName: Name,
    ): DependencyName[] {
        const functions = this.makeConversionNames(typeName);
        this._namedTypeFunctions.set(typeName, functions);
        return [functions.encoder, functions.decoder];
    }

    protected makeTopLevelDependencyNames(
        t: Type,
        topLevelName: Name,
    ): DependencyName[] {
        // Named-type top-levels already have conversion functions from their
        // named-type dependency names; only structural ones need their own.
        if (this.namedTypeToNameForTopLevel(t) !== undefined) {
            return [];
        }

        const functions = this.makeConversionNames(topLevelName);
        this._topLevelFunctions.set(topLevelName, functions);
        return [functions.encoder, functions.decoder];
    }

    private makeConversionNames(typeName: Name): NamedTypeFunctions {
        const encoder = new DependencyName(
            snakeNamingFunction,
            typeName.order,
            (lookup) => `${lookup(typeName)}_to_json`,
        );
        const decoder = new DependencyName(
            snakeNamingFunction,
            typeName.order,
            (lookup) => `${lookup(typeName)}_decoder`,
        );
        return { encoder, decoder };
    }

    protected get commentLineStart(): string {
        return "// ";
    }

    // `gleam format` removes blank lines before a comment that ends the file.
    protected get hasBlankLineBeforeFooter(): boolean {
        return false;
    }

    protected emitDescriptionBlock(lines: Sourcelike[]): void {
        this.emitCommentLines(lines, { lineStart: "/// " });
    }

    private nameToString(name: Name): string {
        return this.sourcelikeToString(name);
    }

    private encoderName(t: Type): string {
        return this.nameToString(this.functionsForType(t).encoder);
    }

    private decoderName(t: Type): string {
        return this.nameToString(this.functionsForType(t).decoder);
    }

    private functionsForType(t: Type): NamedTypeFunctions {
        const name = this.nameForNamedType(t);
        const functions = this._namedTypeFunctions.get(name);
        if (functions === undefined) {
            throw new Error(`No conversion functions for type ${name}`);
        }

        return functions;
    }

    // Manual, absolute-column line emission. The renderer keeps its own
    // indentation at zero and bakes indentation into the emitted text so that
    // the pretty-printer's byte-exact layout survives to the output.
    private line(indent: number, content = ""): void {
        if (content === "") {
            this.emitLine();
            return;
        }

        this.emitLine(" ".repeat(indent), content);
    }

    private emitText(content: string): void {
        for (const physicalLine of content.split("\n")) {
            this.emitLine(physicalLine);
        }
    }

    private emitDoc(indent: number, doc: Doc): void {
        const rendered = render(doc, indent, indent);
        this.emitText(`${" ".repeat(indent)}${rendered.text}`);
    }

    // Emit `lhs <op> rhs`, reproducing how `gleam format` lays out `let` and
    // case-arm right-hand sides: keep a collection literal attached to the
    // operator, but push any other over-long expression to the next line.
    private emitBinding(
        indent: number,
        lhs: string,
        op: string,
        rhs: Doc,
    ): void {
        // A binding moves an over-long right-hand side to the next line (or
        // hugs a collection literal); breaking there does not free a trailing
        // lambda's `}`, so no trailing slack applies to the fit decision.
        const prefix = `${lhs} ${op} `;
        const flatLine = `${prefix}${flat(rhs)}`;
        if (indent + width(flatLine) <= MAX_WIDTH) {
            this.line(indent, flatLine);
            return;
        }

        if (isCollection(rhs)) {
            const rendered = render(rhs, indent, indent + width(prefix));
            this.emitText(`${" ".repeat(indent)}${prefix}${rendered.text}`);
            return;
        }

        this.line(indent, `${lhs} ${op}`);
        this.emitDoc(indent + 2, rhs);
    }

    private typeDoc(t: Type): Doc {
        return matchType<Doc>(
            t,
            (_anyType) => text("JsonValue"),
            (_nullType) => text("Nil"),
            (_boolType) => text("Bool"),
            (_integerType) => text("Int"),
            (_doubleType) => text("Float"),
            (_stringType) => text("String"),
            (arrayType) => call("List", [this.typeDoc(arrayType.items)]),
            (classType) =>
                text(this.nameToString(this.nameForNamedType(classType))),
            (mapType) =>
                call("dict.Dict", [
                    text("String"),
                    this.typeDoc(mapType.values),
                ]),
            (enumType) =>
                text(this.nameToString(this.nameForNamedType(enumType))),
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null) {
                    return call("option.Option", [this.typeDoc(nullable)]);
                }

                const [hasNull] = removeNullFromUnion(unionType);
                const name = text(
                    this.nameToString(this.nameForNamedType(unionType)),
                );
                return hasNull !== null ? call("option.Option", [name]) : name;
            },
        );
    }

    private encodeDoc(t: Type, value: Doc): Doc {
        return matchType<Doc>(
            t,
            (_anyType) => call("json_value_to_json", [value]),
            (_nullType) => text("json.null()"),
            (_boolType) => call("json.bool", [value]),
            (_integerType) => call("json.int", [value]),
            (_doubleType) => call("json.float", [value]),
            (_stringType) => call("json.string", [value]),
            (arrayType) =>
                call("json.array", [value, this.encoderFn(arrayType.items)]),
            (classType) => call(this.encoderName(classType), [value]),
            (mapType) =>
                call("json.dict", [
                    value,
                    lambda("key", text("key")),
                    this.encoderFn(mapType.values),
                ]),
            (enumType) => call(this.encoderName(enumType), [value]),
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null) {
                    return call("json.nullable", [
                        value,
                        this.encoderFn(nullable),
                    ]);
                }

                const [hasNull] = removeNullFromUnion(unionType);
                if (hasNull !== null) {
                    return call("json.nullable", [
                        value,
                        text(this.encoderName(unionType)),
                    ]);
                }

                return call(this.encoderName(unionType), [value]);
            },
        );
    }

    private encoderFn(t: Type): Doc {
        return matchType<Doc>(
            t,
            (_anyType) => text("json_value_to_json"),
            (_nullType) => lambda("_", text("json.null()")),
            (_boolType) => text("json.bool"),
            (_integerType) => text("json.int"),
            (_doubleType) => text("json.float"),
            (_stringType) => text("json.string"),
            (arrayType) =>
                lambda(
                    "value",
                    call("json.array", [
                        text("value"),
                        this.encoderFn(arrayType.items),
                    ]),
                ),
            (classType) => text(this.encoderName(classType)),
            (mapType) =>
                lambda(
                    "value",
                    call("json.dict", [
                        text("value"),
                        lambda("key", text("key")),
                        this.encoderFn(mapType.values),
                    ]),
                ),
            (enumType) => text(this.encoderName(enumType)),
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null) {
                    return lambda(
                        "value",
                        call("json.nullable", [
                            text("value"),
                            this.encoderFn(nullable),
                        ]),
                    );
                }

                const [hasNull] = removeNullFromUnion(unionType);
                if (hasNull !== null) {
                    return lambda(
                        "value",
                        call("json.nullable", [
                            text("value"),
                            text(this.encoderName(unionType)),
                        ]),
                    );
                }

                return text(this.encoderName(unionType));
            },
        );
    }

    private isNullableType(t: Type): boolean {
        if (t instanceof UnionType) {
            if (nullableFromUnion(t) !== null) {
                return true;
            }

            const [hasNull] = removeNullFromUnion(t);
            return hasNull !== null;
        }

        return false;
    }

    // Both absent (optional) and null (nullable) properties map to `Option`.
    private isGleamOptional(t: Type, isOptional: boolean): boolean {
        return isOptional || this.isNullableType(t);
    }

    private innerTypeDoc(t: Type): Doc {
        if (t instanceof UnionType) {
            const nullable = nullableFromUnion(t);
            if (nullable !== null) {
                return this.typeDoc(nullable);
            }

            return text(this.nameToString(this.nameForNamedType(t)));
        }

        return this.typeDoc(t);
    }

    // Encode the non-null representation of `t` (the value already unwrapped
    // from its `Option`).
    private encodeInner(t: Type, value: Doc): Doc {
        if (t instanceof UnionType) {
            const nullable = nullableFromUnion(t);
            if (nullable !== null) {
                return this.encodeDoc(nullable, value);
            }

            return call(this.encoderName(t), [value]);
        }

        return this.encodeDoc(t, value);
    }

    private decoderDoc(t: Type): Doc {
        return matchType<Doc>(
            t,
            (_anyType) => call("json_value_decoder", []),
            (_nullType) => call("decode.success", [text("Nil")]),
            (_boolType) => text("decode.bool"),
            (_integerType) => text("decode.int"),
            // On Erlang `decode.float` rejects an integral JSON number, so a
            // `number` field must accept an int and widen it.
            (_doubleType) =>
                call("decode.one_of", [
                    text("decode.float"),
                    list([
                        call("decode.map", [
                            text("decode.int"),
                            text("int.to_float"),
                        ]),
                    ]),
                ]),
            (_stringType) => text("decode.string"),
            (arrayType) =>
                call("decode.list", [this.decoderDoc(arrayType.items)]),
            (classType) => call(this.decoderName(classType), []),
            (mapType) =>
                call("decode.dict", [
                    text("decode.string"),
                    this.decoderDoc(mapType.values),
                ]),
            (enumType) => call(this.decoderName(enumType), []),
            (unionType) => {
                const nullable = nullableFromUnion(unionType);
                if (nullable !== null) {
                    return call("decode.optional", [this.decoderDoc(nullable)]);
                }

                const [hasNull] = removeNullFromUnion(unionType);
                if (hasNull !== null) {
                    return call("decode.optional", [
                        call(this.decoderName(unionType), []),
                    ]);
                }

                return call(this.decoderName(unionType), []);
            },
        );
    }

    private decoderInner(t: Type): Doc {
        if (t instanceof UnionType) {
            const nullable = nullableFromUnion(t);
            if (nullable !== null) {
                return this.decoderDoc(nullable);
            }

            return call(this.decoderName(t), []);
        }

        return this.decoderDoc(t);
    }

    // Emit a `use <binding> <- <call>` line, breaking the call in place when
    // it overflows (its arguments break; the `use ... <-` prefix stays put).
    private emitUse(indent: number, binding: string, callDoc: Doc): void {
        // A name that is too long moves to its own line.
        const start = `use ${binding}`;
        if (indent + start.length >= MAX_WIDTH) {
            this.line(indent, "use");
            this.line(indent + 2, binding);
            const rendered = render(callDoc, indent, indent + "<- ".length);
            this.emitText(`${" ".repeat(indent)}<- ${rendered.text}`);
            return;
        }

        const prefix = `${start} <- `;
        const flatLine = `${prefix}${flat(callDoc)}`;
        if (indent + width(flatLine) <= MAX_WIDTH + trailingSlack(callDoc)) {
            this.line(indent, flatLine);
            return;
        }

        const rendered = render(callDoc, indent, indent + width(prefix));
        this.emitText(`${" ".repeat(indent)}${prefix}${rendered.text}`);
    }

    /** Emit the constructor of a record, with its fields. */
    private emitConstructor(c: ClassType, name: string): void {
        const fields: Array<{
            description: string[] | undefined;
            name: string;
            type: Doc;
        }> = [];
        this.forEachClassProperty(c, "none", (fieldName, jsonName, p) => {
            fields.push({
                description: this.descriptionForClassProperty(c, jsonName),
                name: this.nameToString(fieldName),
                type: this.isGleamOptional(p.type, p.isOptional)
                    ? call("option.Option", [this.innerTypeDoc(p.type)])
                    : this.typeDoc(p.type),
            });
        });

        if (fields.length === 0) {
            this.line(2, name);
            return;
        }

        if (fields.every((f) => f.description === undefined)) {
            const docs = fields.map((f) => seq(text(`${f.name}: `), f.type));
            this.emitText(`  ${renderType(call(name, docs), 2, 2)}`);
            return;
        }

        this.line(2, `${name}(`);
        for (const f of fields) {
            this.indent(() =>
                this.indent(() => this.emitDescription(f.description)),
            );
            const prefix = `${f.name}: `;
            const type = renderType(f.type, 4, 4 + prefix.length);
            this.emitText(`    ${prefix}${type},`);
        }
        this.line(2, ")");
    }

    private emitClassType(c: ClassType, className: Name): void {
        const name = this.nameToString(className);
        this.emitDescription(this.descriptionForType(c));
        this.line(0, `pub type ${name} {`);
        this.emitConstructor(c, name);
        this.line(0, "}");
    }

    private emitEnumType(e: EnumType, enumName: Name): void {
        this.emitDescription(this.descriptionForType(e));
        this.line(0, `pub type ${this.nameToString(enumName)} {`);
        this.forEachEnumCase(e, "none", (caseName) => {
            this.line(2, this.nameToString(caseName));
        });
        this.line(0, "}");
    }

    private emitUnionType(u: UnionType, unionName: Name): void {
        this.emitDescription(this.descriptionForType(u));
        this.line(0, `pub type ${this.nameToString(unionName)} {`);
        for (const [memberName, t] of this.membersOfUnion(u)) {
            if (t instanceof ClassType && this.isInlinedInUnion(t)) {
                this.indent(() =>
                    this.emitDescription(this.descriptionForType(t)),
                );
                this.emitConstructor(t, memberName);
            } else {
                const variant = call(memberName, [this.typeDoc(t)]);
                this.emitText(`  ${renderType(variant, 2, 2)}`);
            }
        }
        this.line(0, "}");
    }

    private membersOfUnion(u: UnionType): Array<[string, Type]> {
        const [, nonNulls] = removeNullFromUnion(u);
        const members: Array<[string, Type]> = [];
        this.forEachUnionMember(u, nonNulls, "none", null, (memberName, t) => {
            members.push([this.nameToString(memberName), t]);
        });
        return members;
    }

    private placeholderSize(t: Type): number {
        const size = this._placeholderSizes.get(t);
        if (size !== undefined) return size;
        return t instanceof ClassType || t instanceof UnionType
            ? Number.POSITIVE_INFINITY
            : 1;
    }

    /** No JSON is valid for a type that always contains itself. */
    private hasPlaceholder(t: Type): boolean {
        return Number.isFinite(this.placeholderSize(t));
    }

    private computePlaceholderSizes(): void {
        const sizeOf = (t: Type): number => {
            if (t instanceof ClassType) {
                let size = 1;
                for (const p of t.getProperties().values()) {
                    size += p.isOptional ? 1 : this.placeholderSize(p.type);
                }
                return size;
            }

            if (t instanceof UnionType && !this.isNullableType(t)) {
                const sizes = Array.from(t.members, (m) =>
                    this.placeholderSize(m),
                );
                return 1 + Math.min(...sizes);
            }

            return 1;
        };

        // The size of a recursive type depends on itself.
        const types = Array.from(this.typeGraph.allTypesUnordered());
        let changed = true;
        while (changed) {
            changed = false;
            for (const t of types) {
                const size = sizeOf(t);
                if (size < this.placeholderSize(t)) {
                    this._placeholderSizes.set(t, size);
                    changed = true;
                }
            }
        }
    }

    /**
     * A decoder that fails must still return a value, which nothing uses. This
     * is the smallest one, which is finite even if the type is recursive.
     */
    private placeholderDoc(t: Type): Doc {
        if (!this.hasPlaceholder(t)) return text("panic");
        if (this.isNullableType(t)) return text("option.None");
        if (t instanceof ClassType) {
            return this.placeholderForConstructor(
                t,
                this.nameToString(this.nameForNamedType(t)),
            );
        }

        if (t instanceof EnumType) {
            let first: string | undefined;
            this.forEachEnumCase(t, "none", (name) => {
                first ??= this.nameToString(name);
            });
            return text(defined(first));
        }

        if (t instanceof UnionType) return this.placeholderForUnion(t);

        return matchType<Doc>(
            t,
            (_anyType) => text("JsonNull"),
            (_nullType) => text("Nil"),
            (_boolType) => text("False"),
            (_integerType) => text("0"),
            (_doubleType) => text("0.0"),
            (_stringType) => text('""'),
            (_arrayType) => list([]),
            (_classType) => panic("Already handled"),
            (_mapType) => call("dict.new", []),
            (_enumType) => panic("Already handled"),
            (_unionType) => panic("Already handled"),
        );
    }

    private placeholderForUnion(u: UnionType): Doc {
        const [name, member] = this.membersOfUnion(u).reduce((a, b) =>
            this.placeholderSize(b[1]) < this.placeholderSize(a[1]) ? b : a,
        );
        return member instanceof ClassType && this.isInlinedInUnion(member)
            ? this.placeholderForConstructor(member, name)
            : call(name, [this.placeholderDoc(member)]);
    }

    private placeholderForConstructor(c: ClassType, name: string): Doc {
        const fields: Doc[] = [];
        this.forEachClassProperty(c, "none", (fieldName, _jsonName, p) => {
            fields.push(
                seq(
                    text(`${this.nameToString(fieldName)}: `),
                    p.isOptional
                        ? text("option.None")
                        : this.placeholderDoc(p.type),
                ),
            );
        });
        return fields.length === 0 ? text(name) : call(name, fields);
    }

    // Emit a `pub fn name(value: Type) -> Return {` header, breaking the
    // parameter list onto its own line when the one-line form exceeds the
    // 80-column limit, exactly as `gleam format` does.
    private emitFnHeader(
        fnName: string,
        paramType: Doc,
        returnType: string,
        paramName = "value",
    ): void {
        // The whole line, trailing ` {` included, must fit in 80 columns.
        const header = `pub fn ${fnName}(${paramName}: ${flat(paramType)}) -> ${returnType} {`;
        if (header.length <= MAX_WIDTH) {
            this.line(0, header);
            return;
        }

        const prefix = `${paramName}: `;
        this.line(0, `pub fn ${fnName}(`);
        this.line(
            2,
            `${prefix}${renderType(paramType, 2, 2 + prefix.length)},`,
        );
        this.line(0, `) -> ${returnType} {`);
    }

    private entryDoc(jsonName: string, value: Doc): Doc {
        return tuple([stringDoc(jsonName), value]);
    }

    /**
     * Emit the body of a function, or of a branch of a `case` if there is a
     * `pattern`, that encodes the record in the variable `value`.
     */
    private emitObjectEncoder(c: ClassType, pattern?: string, tag?: Doc): void {
        const required: Doc[] = tag === undefined ? [] : [tag];
        const optional: Array<{ jsonName: string; name: Name; type: Type }> =
            [];
        this.forEachClassProperty(c, "none", (name, jsonName, p) => {
            // A nullable property that is required stays in the JSON as `null`.
            if (p.isOptional) {
                optional.push({ jsonName, name, type: p.type });
            } else {
                required.push(
                    this.entryDoc(
                        jsonName,
                        this.encodeDoc(
                            p.type,
                            text(`value.${this.nameToString(name)}`),
                        ),
                    ),
                );
            }
        });

        if (optional.length === 0) {
            const object = call("json.object", [list(required)]);
            if (pattern === undefined) {
                this.emitDoc(2, object);
            } else {
                this.emitBinding(4, pattern, "->", object);
            }

            return;
        }

        const indent = pattern === undefined ? 2 : 6;
        if (pattern !== undefined) this.line(4, `${pattern} -> {`);
        this.emitBinding(indent, "let fields", "=", list(required));
        for (const { jsonName, name, type } of optional) {
            const field = `value.${this.nameToString(name)}`;
            const header = `let fields = case ${field} {`;
            if (indent + header.length <= MAX_WIDTH) {
                this.line(indent, header);
            } else {
                this.line(indent, "let fields = case");
                this.line(indent + 2, field);
                this.line(indent, "{");
            }

            const inner = type.kind === "null" ? "_" : "inner";
            this.emitBinding(
                indent + 2,
                `option.Some(${inner})`,
                "->",
                list(
                    [
                        this.entryDoc(
                            jsonName,
                            this.encodeInner(type, text("inner")),
                        ),
                    ],
                    text("fields"),
                ),
            );
            this.line(indent + 2, "option.None -> fields");
            this.line(indent, "}");
        }

        this.emitDoc(indent, call("json.object", [text("fields")]));
        if (pattern !== undefined) this.line(4, "}");
    }

    private emitClassEncoder(c: ClassType, className: Name): void {
        const usesValue = Array.from(c.getProperties().values()).some(
            (p) => p.isOptional || p.type.kind !== "null",
        );
        this.emitFnHeader(
            this.encoderName(c),
            text(this.nameToString(className)),
            "json.Json",
            usesValue ? "value" : "_value",
        );
        this.emitObjectEncoder(c);
        this.line(0, "}");
    }

    private emitEnumEncoder(e: EnumType, enumName: Name): void {
        const typeName = this.nameToString(enumName);
        const encoder = this.encoderName(e);
        this.emitFnHeader(encoder, text(typeName), "json.Json");
        this.line(2, "case value {");
        this.forEachEnumCase(e, "none", (caseName, jsonName) => {
            this.emitBinding(
                4,
                this.nameToString(caseName),
                "->",
                call("json.string", [stringDoc(jsonName)]),
            );
        });
        this.line(2, "}");
        this.line(0, "}");
    }

    private emitUnionEncoder(u: UnionType, unionName: Name): void {
        const typeName = this.nameToString(unionName);
        const discriminated = discriminatedUnionForType(u);
        this.emitFnHeader(this.encoderName(u), text(typeName), "json.Json");
        this.line(2, "case value {");
        for (const [memberName, t] of this.membersOfUnion(u)) {
            if (
                discriminated !== undefined &&
                t instanceof ClassType &&
                this.isInlinedInUnion(t)
            ) {
                const { property, values } = discriminated;
                this.emitObjectEncoder(
                    t,
                    t.getProperties().size === 0
                        ? memberName
                        : `${memberName}(..)`,
                    this.entryDoc(
                        property,
                        call("json.string", [
                            stringDoc(defined(values.get(t))),
                        ]),
                    ),
                );
            } else {
                let pattern = `${memberName}(inner)`;
                if (4 + width(pattern) > MAX_WIDTH) {
                    this.line(4, `${memberName}(`);
                    this.line(6, "inner,");
                    pattern = ")";
                }

                this.emitBinding(
                    4,
                    pattern,
                    "->",
                    this.encodeDoc(t, text("inner")),
                );
            }
        }
        this.line(2, "}");
        this.line(0, "}");
    }

    // A top level that is not a named type — a list, a dict, or a primitive —
    // has no declaration of its own. Gleam discourages type aliases, so the
    // conversion functions spell the structural type out in their signatures
    // instead of hiding it behind `pub type TopLevel = List(Person)`.
    private emitTopLevelEncoder(t: Type, name: Name): void {
        const functions = this._topLevelFunctions.get(name);
        if (functions === undefined) {
            return;
        }

        const encoder = this.nameToString(functions.encoder);
        this.emitFnHeader(
            encoder,
            this.typeDoc(t),
            "json.Json",
            t.kind === "null" ? "_value" : "value",
        );
        this.emitDoc(2, this.encodeDoc(t, text("value")));
        this.line(0, "}");
    }

    private emitJsonValueType(): void {
        this.line(0, "pub type JsonValue {");
        this.line(2, "JsonNull");
        this.line(2, "JsonBool(Bool)");
        this.line(2, "JsonInt(Int)");
        this.line(2, "JsonFloat(Float)");
        this.line(2, "JsonString(String)");
        this.line(2, "JsonArray(List(JsonValue))");
        this.line(2, "JsonObject(dict.Dict(String, JsonValue))");
        this.line(0, "}");
    }

    private emitJsonValueEncoder(): void {
        this.emitFnHeader("json_value_to_json", text("JsonValue"), "json.Json");
        this.line(2, "case value {");
        this.line(4, "JsonNull -> json.null()");
        this.line(4, "JsonBool(inner) -> json.bool(inner)");
        this.line(4, "JsonInt(inner) -> json.int(inner)");
        this.line(4, "JsonFloat(inner) -> json.float(inner)");
        this.line(4, "JsonString(inner) -> json.string(inner)");
        this.line(
            4,
            "JsonArray(inner) -> json.array(inner, json_value_to_json)",
        );
        this.emitDoc(
            4,
            seq(
                text("JsonObject(inner) -> "),
                call("json.dict", [
                    text("inner"),
                    lambda("key", text("key")),
                    text("json_value_to_json"),
                ]),
            ),
        );
        this.line(2, "}");
        this.line(0, "}");
    }

    // Emit a `pub fn name() -> decode.Decoder(Type) {` header, breaking the
    // return type when the one-line form is too wide.
    //
    // Unlike `emitFnHeader`, the signature without the trailing ` {` is what
    // must fit in 80 columns: this form stays on one line at 82 columns
    // including the brace and breaks at 83.
    private emitDecoderHeader(fnName: string, returnType: Doc): void {
        const signature = `pub fn ${fnName}() -> decode.Decoder(${flat(returnType)})`;
        if (signature.length <= MAX_WIDTH) {
            this.line(0, `${signature} {`);
            return;
        }

        this.line(0, `pub fn ${fnName}() -> decode.Decoder(`);
        this.line(2, `${renderType(returnType, 2, 2)},`);
        this.line(0, ") {");
    }

    private emitClassDecoder(c: ClassType, className: Name): void {
        const typeName = this.nameToString(className);
        this.emitDecoderHeader(this.decoderName(c), text(typeName));
        // A decoder that reaches itself and omits `decode.recursive`
        // compiles clean, then hangs forever at construction time. The guard
        // re-runs the body on every decode, so emit it only where needed.
        if (this.isCycleBreakerType(c)) {
            this.line(2, "use <- decode.recursive");
        }

        if (c.getProperties().size === 0) {
            // A property-less record still models a JSON object, so require one
            // (rather than `decode.success`, which would accept any value).
            this.emitDoc(
                2,
                call("decode.map", [
                    call("decode.dict", [
                        text("decode.string"),
                        text("decode.dynamic"),
                    ]),
                    lambda("_", text(typeName)),
                ]),
            );
        } else {
            this.emitObjectDecoder(2, c, typeName);
        }

        this.line(0, "}");
    }

    /** Emit the statements that decode the fields and make the record. */
    private emitObjectDecoder(
        indent: number,
        c: ClassType,
        constructorName: string,
    ): void {
        const fields: Doc[] = [];
        this.forEachClassProperty(c, "none", (name, jsonName, p) => {
            const label = this.nameToString(name);
            // It must not hide the decoder of a type.
            const isLikeDecoder = label.endsWith("_decoder");
            const binding = isLikeDecoder ? `${label}_` : label;
            const key = stringDoc(jsonName);
            const nullable = this.isNullableType(p.type);
            // Absence and null are handled by separate combinators, so a field
            // that admits only one of them must reject the other:
            //   - `optional_field` accepts a missing key (default `None`).
            //   - `optional` accepts a null value (mapping it to `None`).
            //   - `map(_, Some)` demands a present, non-null value.
            let decoder: Doc;
            if (p.isOptional) {
                decoder = call("decode.optional_field", [
                    key,
                    text("option.None"),
                    nullable
                        ? call("decode.optional", [this.decoderInner(p.type)])
                        : call("decode.map", [
                              this.decoderInner(p.type),
                              text("option.Some"),
                          ]),
                ]);
            } else if (isDecodedForever(c, p) && this.hasPlaceholder(p.type)) {
                decoder = call(requiredFieldName, [
                    key,
                    this.placeholderDoc(p.type),
                    this.decoderDoc(p.type),
                ]);
            } else {
                decoder = call("decode.field", [key, this.decoderDoc(p.type)]);
            }

            this.emitUse(indent, binding, decoder);
            fields.push(
                text(isLikeDecoder ? `${label}: ${binding}` : `${label}:`),
            );
        });

        this.emitDoc(
            indent,
            call("decode.success", [call(constructorName, fields)]),
        );
    }

    // Decodes a field like `decode.field`, and fails with the same error.
    private emitRequiredField(): void {
        this.emitMultiline(`// Unlike \`decode.field\`, this doesn't run the decoder if the field is missing,
// because the decoder of a recursive type would then never finish.
fn ${requiredFieldName}(
    name: String,
    placeholder: t,
    decoder: decode.Decoder(t),
    next: fn(t) -> decode.Decoder(final),
) -> decode.Decoder(final) {
    use field <- decode.optional_field(
        name,
        option.None,
        decode.map(decoder, option.Some),
    )
    case field {
        option.Some(value) -> next(value)
        option.None ->
            decode.at([name], decode.failure(placeholder, "Field"))
            |> decode.then(next)
    }
}`);
    }

    private emitEnumDecoder(e: EnumType, enumName: Name): void {
        const typeName = this.nameToString(enumName);
        this.emitDecoderHeader(this.decoderName(e), text(typeName));
        this.emitUse(
            2,
            "variant",
            call("decode.then", [text("decode.string")]),
        );

        const cases: Array<{ jsonName: string; name: Name }> = [];
        this.forEachEnumCase(e, "none", (name, jsonName) => {
            cases.push({ jsonName, name });
        });

        this.line(2, "case variant {");
        for (const { jsonName, name } of cases) {
            this.emitBinding(
                4,
                flat(stringDoc(jsonName)),
                "->",
                call("decode.success", [text(this.nameToString(name))]),
            );
        }

        const placeholder = this.nameToString(cases[0].name);
        this.emitBinding(
            4,
            "_",
            "->",
            call("decode.failure", [text(placeholder), text(`"${typeName}"`)]),
        );
        this.line(2, "}");
        this.line(0, "}");
    }

    private emitDiscriminatedUnionDecoder(
        u: UnionType,
        typeName: string,
        { property, values }: DiscriminatedUnion,
    ): void {
        this.emitUse(
            2,
            "tag",
            call("decode.field", [stringDoc(property), text("decode.string")]),
        );
        this.line(2, "case tag {");
        for (const [memberName, t] of this.membersOfUnion(u)) {
            if (!(t instanceof ClassType)) {
                return panic("Discriminated unions only have classes");
            }

            const pattern = flat(stringDoc(defined(values.get(t))));
            if (!this.isInlinedInUnion(t)) {
                this.emitBinding(
                    4,
                    pattern,
                    "->",
                    call("decode.map", [this.decoderDoc(t), text(memberName)]),
                );
            } else if (t.getProperties().size === 0) {
                this.emitBinding(
                    4,
                    pattern,
                    "->",
                    call("decode.success", [text(memberName)]),
                );
            } else {
                this.line(4, `${pattern} -> {`);
                this.emitObjectDecoder(6, t, memberName);
                this.line(4, "}");
            }
        }
        this.emitBinding(
            4,
            "_",
            "->",
            call("decode.failure", [
                this.placeholderDoc(u),
                stringDoc(typeName),
            ]),
        );
        this.line(2, "}");
    }

    private emitUnionDecoder(u: UnionType, unionName: Name): void {
        const typeName = this.nameToString(unionName);
        const [, nonNulls] = removeNullFromUnion(u);
        this.emitDecoderHeader(this.decoderName(u), text(typeName));
        const discriminated = discriminatedUnionForType(u);
        if (discriminated !== undefined) {
            // This needs no `decode.recursive`, because it only gets to the
            // decoders of the members once it has read the discriminator.
            this.emitDiscriminatedUnionDecoder(u, typeName, discriminated);
            this.line(0, "}");
            return;
        }

        if (this.isCycleBreakerType(u)) {
            this.line(2, "use <- decode.recursive");
        }

        const members: Doc[] = [];
        let anyMember: Doc | undefined;
        const hasIntegerVariant = Array.from(nonNulls).some(
            (t) => t.kind === "integer",
        );
        this.forEachUnionMember(u, nonNulls, "none", null, (memberName, t) => {
            // The lenient number decoder accepts integers too, so next to an
            // integer variant it would shadow that variant whichever order
            // `one_of` tries them in; the integer variant already covers
            // integral input, so here the double variant demands a true float.
            const memberDecoder =
                hasIntegerVariant && t.kind === "double"
                    ? text("decode.float")
                    : this.decoderDoc(t);
            const variant = call("decode.map", [
                memberDecoder,
                text(this.nameToString(memberName)),
            ]);
            // `JsonValue` matches every input, so its variant must come last
            // or it would shadow the others.
            if (t.kind === "any") {
                anyMember = variant;
            } else {
                members.push(variant);
            }
        });

        if (anyMember !== undefined) {
            members.push(anyMember);
        }

        this.emitOneOf(members);
        this.line(0, "}");
    }

    private emitOneOf(members: Doc[]): void {
        this.emitDoc(
            2,
            call("decode.one_of", [members[0], list(members.slice(1))]),
        );
    }

    private emitTopLevelDecoder(t: Type, name: Name): void {
        const functions = this._topLevelFunctions.get(name);
        if (functions === undefined) {
            return;
        }

        this.emitDecoderHeader(
            this.nameToString(functions.decoder),
            this.typeDoc(t),
        );
        if (this.isCycleBreakerType(t)) {
            this.line(2, "use <- decode.recursive");
        }
        this.emitDoc(2, this.decoderDoc(t));
        this.line(0, "}");
    }

    private emitJsonValueDecoder(): void {
        this.emitDecoderHeader("json_value_decoder", text("JsonValue"));
        // Always guarded: the JsonArray and JsonObject variants below call
        // `json_value_decoder()` in eager argument position, so this decoder
        // is literally self-recursive.
        this.line(2, "use <- decode.recursive");
        this.emitOneOf([
            call("decode.map", [text("decode.bool"), text("JsonBool")]),
            call("decode.map", [text("decode.int"), text("JsonInt")]),
            call("decode.map", [text("decode.float"), text("JsonFloat")]),
            call("decode.map", [text("decode.string"), text("JsonString")]),
            call("decode.map", [
                call("decode.list", [call("json_value_decoder", [])]),
                text("JsonArray"),
            ]),
            call("decode.map", [
                call("decode.dict", [
                    text("decode.string"),
                    call("json_value_decoder", []),
                ]),
                text("JsonObject"),
            ]),
            call("decode.success", [text("JsonNull")]),
        ]);
        this.line(0, "}");
    }

    // Whether decoding `t` applies the lenient number decoder (`decode.float`
    // with an `int.to_float` fallback) to a double child.
    private hasLenientDouble(t: Type): boolean {
        if (t instanceof ClassType) {
            for (const [, p] of t.getProperties()) {
                if (p.type.kind === "double") {
                    return true;
                }
            }

            return false;
        }

        if (t instanceof UnionType) {
            const [, nonNulls] = removeNullFromUnion(t);
            const kinds = new Set(Array.from(nonNulls).map((m) => m.kind));
            return kinds.has("double") && !kinds.has("integer");
        }

        if (t instanceof ArrayType) {
            return t.items.kind === "double";
        }

        if (t instanceof MapType) {
            return t.values.kind === "double";
        }

        return false;
    }

    private computeNeeds(): void {
        for (const t of this.typeGraph.allTypesUnordered()) {
            if (t.kind === "any") {
                this._needsJsonValue = true;
            }

            if (t instanceof ClassType) {
                for (const [, p] of t.getProperties()) {
                    if (this.isGleamOptional(p.type, p.isOptional)) {
                        this._needsOption = true;
                    }

                    if (
                        !this._options.justTypes &&
                        isDecodedForever(t, p) &&
                        this.hasPlaceholder(p.type)
                    ) {
                        this._needsRequiredField = true;
                        this._needsOption = true;
                    }
                }
            }

            if (t instanceof UnionType) {
                if (nullableFromUnion(t) !== null) {
                    this._needsOption = true;
                } else {
                    const [hasNull] = removeNullFromUnion(t);
                    if (hasNull !== null) {
                        this._needsOption = true;
                    }
                }
            }

            if (t.kind === "map") {
                this._needsDict = true;
            }

            // The lenient number decoder widens an int with `int.to_float`;
            // a union double next to an integer variant decodes strictly and
            // does not need `gleam/int`.
            if (this.hasLenientDouble(t)) {
                this._needsInt = true;
            }
        }

        // A bare double top level also decodes with the lenient decoder.
        for (const t of this.topLevels.values()) {
            if (t.kind === "double") {
                this._needsInt = true;
            }
        }

        // The `JsonObject` variant of `JsonValue` carries a `Dict`.
        if (this._needsJsonValue) {
            this._needsDict = true;
        }
    }

    private emitUsage(): void {
        if (this.leadingComments !== undefined) {
            this.emitComments(this.leadingComments);
            return;
        }

        if (this._options.justTypes) return;

        this.emitUsageGuide(
            this.topLevelExamples((t, topLevelName) => {
                const { decoder, encoder } =
                    this._topLevelFunctions.get(topLevelName) ??
                    this.functionsForType(t);
                return [
                    ["json.parse(text, ", decoder, "())"],
                    ["json.to_string(", encoder, "(value))"],
                ];
            }),
            ["gleam_json"],
        );
    }

    private emitImports(): void {
        const { justTypes } = this._options;
        // `gleam format` sorts these.
        if (this._needsDict) this.emitLine("import gleam/dict");
        if (!justTypes) {
            this.emitLine("import gleam/dynamic/decode");
            if (this._needsInt) this.emitLine("import gleam/int");
            this.emitLine("import gleam/json");
        }

        if (this._needsOption) this.emitLine("import gleam/option");
    }

    private emitEncoders(): void {
        if (this._needsJsonValue) {
            this.ensureBlankLine();
            this.emitJsonValueEncoder();
        }

        this.forEachObject("leading-and-interposing", (c: ClassType, name) => {
            if (!this.isInlinedInUnion(c)) this.emitClassEncoder(c, name);
        });
        this.forEachEnum("leading-and-interposing", (e, name) =>
            this.emitEnumEncoder(e, name),
        );
        this.forEachUnion("leading-and-interposing", (u, name) =>
            this.emitUnionEncoder(u, name),
        );
        this.forEachTopLevel(
            "leading-and-interposing",
            (t, name) => this.emitTopLevelEncoder(t, name),
            (t) => this.namedTypeToNameForTopLevel(t) === undefined,
        );
    }

    private emitDecoders(): void {
        if (this._needsRequiredField) {
            this.ensureBlankLine();
            this.emitRequiredField();
        }

        if (this._needsJsonValue) {
            this.ensureBlankLine();
            this.emitJsonValueDecoder();
        }

        this.forEachObject("leading-and-interposing", (c: ClassType, name) => {
            if (!this.isInlinedInUnion(c)) this.emitClassDecoder(c, name);
        });
        this.forEachEnum("leading-and-interposing", (e, name) =>
            this.emitEnumDecoder(e, name),
        );
        this.forEachUnion("leading-and-interposing", (u, name) =>
            this.emitUnionDecoder(u, name),
        );
        this.forEachTopLevel(
            "leading-and-interposing",
            (t, name) => this.emitTopLevelDecoder(t, name),
            (t) => this.namedTypeToNameForTopLevel(t) === undefined,
        );
    }

    protected emitSourceStructure(): void {
        this.computePlaceholderSizes();
        this.computeNeeds();

        this.emitUsage();
        this.ensureBlankLine();
        this.emitImports();

        if (this._needsJsonValue) {
            this.ensureBlankLine();
            this.emitJsonValueType();
        }

        this.forEachObject("leading-and-interposing", (c: ClassType, name) => {
            if (!this.isInlinedInUnion(c)) this.emitClassType(c, name);
        });
        this.forEachEnum("leading-and-interposing", (e, name) =>
            this.emitEnumType(e, name),
        );
        this.forEachUnion("leading-and-interposing", (u, name) =>
            this.emitUnionType(u, name),
        );
        if (this._options.justTypes) return;

        this.emitEncoders();
        this.emitDecoders();
    }
}
