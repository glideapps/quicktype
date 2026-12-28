import {
    NameAnnotationData,
    TypeBoundaryAnnotationData,
} from "./Annotation.js";
import type { Name } from "./Naming.js";
import type { Annotation, SerializedRenderResult } from "./Source.js";
import type { Type } from "./Type/Type.js";

/** Lines of the output, counted from 0.  Both are included. */
export interface LineRange {
    first: number;
    last: number;
}

/** Where the output has the code for a named type. */
export interface TracedType {
    /**
     * The part of `lines` that declares the type and its members, without any
     * methods, constructors or serialization code that come after them.
     */
    declaration: LineRange;
    /** All the code for the type that is next to its declaration. */
    lines: LineRange;
    /** The lines that declare the type's properties or enum cases, by their names in JSON. */
    members: ReadonlyMap<string, number>;
    name: string;
    nameLine: number;
    type: Type;
}

/** Connects the types that quicktype inferred with their code. */
export interface TypeTrace {
    topLevels: ReadonlyMap<string, Type>;
    /** In the order of their code. */
    types: readonly TracedType[];
}

/** A named type, and the names of its properties or enum cases. */
export interface NamedTypeInfo {
    members: ReadonlyMap<string, Name | undefined>;
    name: Name;
    type: Type;
}

function escapeRegExp(text: string): string {
    return text.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&");
}

const commentRegExp = /^\s*(?:\/\/|\/?\*|#(?![\w[])|--|;)/;

class FileTracer {
    private readonly _nameLines = new Map<Name, number[]>();

    private readonly _blocks = new Map<Type, LineRange[]>();

    public constructor(
        private readonly _lines: readonly string[],
        annotations: readonly Annotation[],
        private readonly _names: ReadonlyMap<Name, string>,
    ) {
        const open = new Map<object, number>();
        for (const { annotation, span } of annotations) {
            const { line, column } = span.start;
            if (annotation instanceof NameAnnotationData) {
                const nameLines = this._nameLines.get(annotation.named);
                if (nameLines === undefined) {
                    this._nameLines.set(annotation.named, [line]);
                } else {
                    nameLines.push(line);
                }
            } else if (annotation instanceof TypeBoundaryAnnotationData) {
                const { type, block, isStart } = annotation;
                const first = open.get(block);
                if (isStart) {
                    open.set(block, line);
                } else if (first !== undefined) {
                    this.addBlock(type, first, column === 0 ? line - 1 : line);
                }
            }
        }
    }

    public trace({ type, name, members }: NamedTypeInfo): TracedType[] {
        // Languages can have several blocks for a type, such as one with its
        // declaration and one with its deserializer.  The declaration is the
        // first that has the most members.
        let best:
            | { block: LineRange; members: Map<string, number> }
            | undefined;
        for (const block of this._blocks.get(type) ?? []) {
            const found = new Map<string, number>();
            for (const [jsonName, member] of members) {
                const line = this.lineOfMember(jsonName, member, block);
                if (line !== undefined) found.set(jsonName, line);
            }

            if (best === undefined || found.size > best.members.size) {
                best = { block, members: found };
            }
        }

        if (best === undefined) return [];

        const { block } = best;
        const nameLines = (this._nameLines.get(name) ?? []).filter(
            (line) => line >= block.first && line <= block.last,
        );
        const memberLines = Array.from(best.members.values());
        const nameLine =
            nameLines.find((line) => !commentRegExp.test(this._lines[line])) ??
            nameLines[0] ??
            block.first;

        // Leave out imports that come before the type in the same block.
        let first = Math.min(nameLine, ...memberLines);
        while (first > block.first && !this.isBlank(first - 1)) first -= 1;

        let last =
            memberLines.length === 0 ? block.last : Math.max(...memberLines);
        // Include a closing brace, but not the start of a method.
        if (
            last < block.last &&
            /^\s*(?:[)\]}>]|end\b)/.test(this._lines[last + 1])
        ) {
            last += 1;
        }

        return [
            {
                type,
                name: this._names.get(name) ?? "",
                nameLine,
                members: best.members,
                declaration: { first, last: Math.max(nameLine, last) },
                lines: { first, last: block.last },
            },
        ];
    }

    private isBlank(line: number): boolean {
        return this._lines[line].trim() === "";
    }

    private addBlock(type: Type, first: number, last: number): void {
        while (first <= last && this.isBlank(first)) first += 1;
        while (last >= first && this.isBlank(last)) last -= 1;
        if (first > last) return;

        const blocks = this._blocks.get(type);
        if (blocks === undefined) {
            this._blocks.set(type, [{ first, last }]);
        } else {
            blocks.push({ first, last });
        }
    }

    private lineOfMember(
        jsonName: string,
        member: Name | undefined,
        { first, last }: LineRange,
    ): number | undefined {
        if (member !== undefined) {
            const line = this._nameLines
                .get(member)
                ?.find((l) => l >= first && l <= last);
            if (line !== undefined) return line;
        }

        // Some renderers turn names into strings before they emit them.
        const patterns = [`^\\s*${escapeRegExp(JSON.stringify(jsonName))}: `];
        const rendered =
            member === undefined ? undefined : this._names.get(member);
        for (const word of [rendered, jsonName]) {
            if (word === undefined || word === "") continue;
            patterns.push(`(?<![\\w-])${escapeRegExp(word)}(?![\\w-])`);
        }

        for (const pattern of patterns) {
            const regExp = new RegExp(pattern);
            for (let line = first; line <= last; line++) {
                if (regExp.test(this._lines[line])) return line;
            }
        }

        return undefined;
    }
}

/**
 * Finds the code of the types in a serialized file, which must have been
 * rendered with `traceTypes`.  The annotations that this needs are not in the
 * result.
 */
export function traceTypes(
    { lines, annotations }: SerializedRenderResult,
    types: readonly NamedTypeInfo[],
    topLevels: ReadonlyMap<string, Type>,
    names: ReadonlyMap<Name, string>,
): SerializedRenderResult {
    const tracer = new FileTracer(lines, annotations, names);
    return {
        lines,
        annotations: annotations.filter(
            ({ annotation }) =>
                !(annotation instanceof NameAnnotationData) &&
                !(annotation instanceof TypeBoundaryAnnotationData),
        ),
        trace: {
            topLevels,
            types: types
                .flatMap((t) => tracer.trace(t))
                .sort((a, b) => a.lines.first - b.lines.first),
        },
    };
}

function offsetTracedType(t: TracedType, offset: number): TracedType {
    const offsetRange = ({ first, last }: LineRange): LineRange => ({
        first: first + offset,
        last: last + offset,
    });
    return {
        ...t,
        nameLine: t.nameLine + offset,
        declaration: offsetRange(t.declaration),
        lines: offsetRange(t.lines),
        members: new Map(
            Array.from(t.members, ([name, line]) => [name, line + offset]),
        ),
    };
}

/**
 * Makes one trace for files that are put together.  `offset` is the line at
 * which each file starts.
 */
export function combineTraces(
    files: ReadonlyArray<{ offset: number; trace: TypeTrace }>,
): TypeTrace | undefined {
    if (files.length === 0) return undefined;

    // A type can have code in several files, such as a header and an
    // implementation.  As in one file, the first with the most members counts.
    const types = new Map<Type, TracedType>();
    for (const { trace, offset } of files) {
        for (const t of trace.types) {
            const existing = types.get(t.type);
            if (
                existing === undefined ||
                t.members.size > existing.members.size
            ) {
                types.set(t.type, offsetTracedType(t, offset));
            }
        }
    }

    return {
        topLevels: files[0].trace.topLevels,
        types: Array.from(types.values()).sort(
            (a, b) => a.lines.first - b.lines.first,
        ),
    };
}
