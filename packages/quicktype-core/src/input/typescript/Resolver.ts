import {
    type Declaration,
    type ImportedName,
    type Location,
    type MappedNode,
    type Module,
    type ObjectNode,
    type Property,
    type ReferenceNode,
    type TypeNode,
    type TypeParameter,
    keyword,
} from "./AST.js";
import { typeScriptError } from "./errors.js";
import { parseTypeScript } from "./Parser.js";

export interface TypeScriptSource {
    /** Used in error messages, and to resolve imports. */
    fileName?: string;
    source: string;
}

/** Find the file that an import refers to. */
export type TypeScriptImportResolver = (
    specifier: string,
    importingFileName: string | undefined,
) => TypeScriptSource | undefined;

// Deeper than any reasonable type, but shallow enough not to overflow the
// stack.
const maximumDepth = 200;

const unsupportedBuiltins: ReadonlyMap<string, string> = new Map([
    ["Set", "use an array type instead"],
    ["ReadonlySet", "use an array type instead"],
    ["WeakMap", "it cannot be represented in JSON"],
    ["WeakSet", "it cannot be represented in JSON"],
    ["Promise", "use the resolved type instead"],
]);

type Substitution = ReadonlyMap<TypeParameter, TypeNode>;

function substitute(node: TypeNode, substitution: Substitution): TypeNode {
    if (substitution.size === 0) return node;

    const go = (n: TypeNode): TypeNode => substitute(n, substitution);
    switch (node.kind) {
        case "parameter":
            return substitution.get(node.parameter) ?? node;
        case "reference":
            return node.typeArguments.length === 0
                ? node
                : { ...node, typeArguments: node.typeArguments.map(go) };
        case "object":
            return {
                ...node,
                indexType: node.indexType && go(node.indexType),
                properties: node.properties.map((p) => ({
                    ...p,
                    type: go(p.type),
                })),
            };
        case "array":
            return { ...node, elementType: go(node.elementType) };
        case "tuple":
            return {
                ...node,
                elements: node.elements.map((e) => ({
                    ...e,
                    type: go(e.type),
                })),
            };
        case "union":
        case "intersection":
            return { ...node, members: node.members.map(go) };
        case "keyof":
            return { ...node, target: go(node.target) };
        case "indexedAccess":
            return { ...node, index: go(node.index), target: go(node.target) };
        case "mapped":
            return {
                ...node,
                constraint: go(node.constraint),
                nameType: node.nameType && go(node.nameType),
                valueType: go(node.valueType),
            };
        case "template":
            return { ...node, types: node.types.map(go) };
        default:
            return node;
    }
}

function isKeyword(node: TypeNode, ...names: string[]): boolean {
    return node.kind === "keyword" && names.indexOf(node.name) >= 0;
}

/** JSON objects don't have properties with these types. */
export function isAbsentInJSON(node: TypeNode): boolean {
    return (
        node.kind === "function" ||
        isKeyword(node, "undefined", "void", "symbol", "never")
    );
}

function isNullish(node: TypeNode): boolean {
    return isKeyword(node, "null", "undefined", "void");
}

/** Resolves names, and evaluates type operators and utility types. */
export class Resolver {
    private readonly _modules: Module[] = [];

    private readonly _modulesByFileName: Map<string, Module> = new Map();

    private readonly _declarationIDs: Map<Declaration, number> = new Map();

    private _depth = 0;

    public constructor(
        sources: readonly TypeScriptSource[],
        private readonly _resolveImport: TypeScriptImportResolver | undefined,
    ) {
        for (const source of sources) {
            this._modules.push(this.loadModule(source));
        }
    }

    public get modules(): readonly Module[] {
        return this._modules;
    }

    private loadModule({ fileName, source }: TypeScriptSource): Module {
        const existing =
            fileName === undefined
                ? undefined
                : this._modulesByFileName.get(fileName);
        if (existing !== undefined) return existing;

        const module = parseTypeScript(source, fileName);
        if (fileName !== undefined) {
            this._modulesByFileName.set(fileName, module);
        }

        return module;
    }

    private withDepth<T>(f: () => T): T {
        if (this._depth >= maximumDepth) {
            this._depth = 0;
            return typeScriptError(
                "A type is nested too deeply, or refers to itself without end",
            );
        }

        this._depth += 1;
        const result = f();
        this._depth -= 1;
        return result;
    }

    // Names

    private importModule(specifier: string, importer: Module): Module {
        const source = this._resolveImport?.(specifier, importer.fileName);
        if (source === undefined) {
            return typeScriptError(
                `Cannot find module '${specifier}'. Include the types you need from it`,
                {
                    module: importer,
                    position: Math.max(0, importer.source.indexOf(specifier)),
                },
            );
        }

        return this.loadModule(source);
    }

    /** `[module, qualified name]` of what the imported name refers to. */
    private resolveImportedName(
        { name, specifier }: ImportedName,
        rest: string,
        importer: Module,
        visited: ReadonlySet<Module>,
    ): [Module, string] | undefined {
        const module = this.importModule(specifier, importer);
        if (name === "*") {
            return rest === ""
                ? undefined
                : this.findExport(module, rest.slice(1), visited);
        }

        return this.findExport(module, name + rest, visited);
    }

    private isDeclared(module: Module, name: string): boolean {
        return module.declarations.has(name) || module.variables.has(name);
    }

    private findExport(
        module: Module,
        name: string,
        visited: ReadonlySet<Module> = new Set(),
    ): [Module, string] | undefined {
        const dot = name.indexOf(".");
        const first = dot < 0 ? name : name.slice(0, dot);
        const rest = dot < 0 ? "" : name.slice(dot);

        const local =
            first === "default"
                ? module.defaultExport
                : module.exportAliases.get(first);
        if (local !== undefined && local !== first) {
            return this.findInModule(module, local + rest, visited);
        }

        const reexport = module.reexports.get(first);
        if (reexport !== undefined) {
            return this.resolveImportedName(reexport, rest, module, visited);
        }

        const found = this.findInModule(module, name, visited);
        if (found !== undefined || visited.has(module)) return found;

        const nowVisited = new Set(visited).add(module);
        for (const specifier of module.starExports) {
            const starModule = this.importModule(specifier, module);
            const starFound = this.findExport(starModule, name, nowVisited);
            if (starFound !== undefined) return starFound;
        }

        return undefined;
    }

    private findInModule(
        module: Module,
        name: string,
        visited: ReadonlySet<Module> = new Set(),
    ): [Module, string] | undefined {
        if (this.isDeclared(module, name)) return [module, name];

        // `Enum.Member`
        const lastDot = name.lastIndexOf(".");
        if (lastDot >= 0) {
            const parent = module.declarations.get(name.slice(0, lastDot));
            if (parent?.kind === "enum") return [module, name];
        }

        const dot = name.indexOf(".");
        const first = dot < 0 ? name : name.slice(0, dot);
        const imported = module.imports.get(first);
        if (imported === undefined) return undefined;
        return this.resolveImportedName(
            imported,
            dot < 0 ? "" : name.slice(dot),
            module,
            visited,
        );
    }

    private findName({
        name,
        scope,
    }: Pick<ReferenceNode, "name" | "scope">): [Module, string] | undefined {
        let { namespace } = scope;
        for (;;) {
            const found = this.findInModule(scope.module, namespace + name);
            if (found !== undefined) return found;
            if (namespace === "") break;
            namespace = namespace.replace(/[^.]+\.$/, "");
        }

        // Files that aren't modules share their declarations.
        for (const module of this._modules) {
            if (this.isDeclared(module, name)) return [module, name];
        }

        return undefined;
    }

    public findDeclaration(reference: ReferenceNode): Declaration | undefined {
        const found = this.findName(reference);
        return found?.[0].declarations.get(found[1]);
    }

    // Type identity

    public declarationID(declaration: Declaration): number {
        let id = this._declarationIDs.get(declaration);
        if (id === undefined) {
            id = this._declarationIDs.size;
            this._declarationIDs.set(declaration, id);
        }

        return id;
    }

    /** A string that is the same for nodes that denote the same type. */
    public typeKey(node: TypeNode): string {
        const keys = (nodes: TypeNode[]): string =>
            nodes.map((n) => this.typeKey(n)).join(",");
        switch (node.kind) {
            case "keyword":
                return node.name;
            case "literal":
                return JSON.stringify(node.value);
            case "parameter":
                return `parameter ${node.parameter.name}`;
            case "reference": {
                const declaration = this.findDeclaration(node);
                const name =
                    declaration === undefined
                        ? node.name
                        : `#${this.declarationID(declaration)}`;
                return `${name}<${keys(node.typeArguments)}>`;
            }

            case "object": {
                const properties = node.properties.map(
                    (p) =>
                        `${JSON.stringify(p.name)}${p.optional ? "?" : ""}:${this.typeKey(p.type)}`,
                );
                const index = node.indexType
                    ? `[${this.typeKey(node.indexType)}]`
                    : "";
                return `{${properties.join(",")}${index}}`;
            }

            case "array":
                return `Array<${this.typeKey(node.elementType)}>`;
            case "tuple":
                return `[${node.elements
                    .map(
                        (e) =>
                            `${e.rest ? "..." : ""}${this.typeKey(e.type)}${e.optional ? "?" : ""}`,
                    )
                    .join(",")}]`;
            case "union":
            case "intersection":
                return `${node.kind}(${keys(node.members)})`;
            case "keyof":
                return `keyof ${this.typeKey(node.target)}`;
            case "indexedAccess":
                return `${this.typeKey(node.target)}[${this.typeKey(node.index)}]`;
            case "mapped":
                return `{[${node.parameter.name} in ${this.typeKey(node.constraint)} as ${
                    node.nameType ? this.typeKey(node.nameType) : ""
                }]${node.optional}:${this.typeKey(node.valueType)}}`;
            case "typeof":
                return `typeof ${node.scope.namespace}${node.name}`;
            case "template":
                return `\`${JSON.stringify(node.texts)}${keys(node.types)}\``;
            case "function":
                return "function";
            case "unsupported":
                return `unsupported ${node.location.position}`;
        }
    }

    /** The type as the user would write it, for error messages. */
    private describe(node: TypeNode): string {
        switch (node.kind) {
            case "keyword":
                return node.name;
            case "literal":
                return JSON.stringify(node.value);
            case "reference":
                return node.typeArguments.length === 0
                    ? node.name
                    : `${node.name}<${node.typeArguments.map((a) => this.describe(a)).join(", ")}>`;
            case "array":
                return `${this.describe(node.elementType)}[]`;
            case "union":
                return node.members.map((m) => this.describe(m)).join(" | ");
            default:
                return "...";
        }
    }

    // Unions

    /** Combine types into a union, leaving out duplicates. */
    private makeUnion(nodes: TypeNode[]): TypeNode {
        const members = new Map<string, TypeNode>();
        const add = (node: TypeNode): void => {
            if (node.kind === "union") {
                node.members.forEach(add);
            } else if (!isKeyword(node, "never")) {
                members.set(this.typeKey(node), node);
            }
        };
        nodes.forEach(add);

        const result = Array.from(members.values());
        if (result.length === 0) return keyword("never");
        const any = result.find((n) => isKeyword(n, "any", "unknown"));
        if (any !== undefined) return any;
        return result.length === 1
            ? result[0]
            : { kind: "union", members: result };
    }

    /**
     * The members of a union, or just the type itself if it isn't one.
     *
     * References to object types are kept, so that their names aren't lost.
     */
    private unionMembers(node: TypeNode): TypeNode[] {
        return this.withDepth(() => {
            const normalized = this.normalize(node);
            if (normalized.kind === "union") {
                const members: TypeNode[] = [];
                for (const member of normalized.members) {
                    members.push(...this.unionMembers(member));
                }

                return members;
            }

            if (isKeyword(normalized, "never")) return [];
            const isNamedObject =
                normalized.kind === "object" &&
                node.kind === "reference" &&
                this.findDeclaration(node) !== undefined;
            return [isNamedObject ? node : normalized];
        });
    }

    private mapUnion(node: TypeNode, f: (n: TypeNode) => TypeNode): TypeNode {
        return this.makeUnion(
            this.unionMembers(node).map((n) => f(this.normalize(n))),
        );
    }

    /**
     * Remove members from a union, keeping the names of the others. The result
     * is the same node if there is nothing to remove.
     */
    public removeMembers(
        node: TypeNode,
        isRemoved: (normalized: TypeNode) => boolean,
    ): TypeNode {
        if (node.kind === "union") {
            const kept = node.members.map((m) =>
                this.removeMembers(m, isRemoved),
            );
            const isUnchanged = kept.every((m, i) => m === node.members[i]);
            return isUnchanged ? node : this.makeUnion(kept);
        }

        const members = this.unionMembers(node);
        const remaining = members.filter((m) => !isRemoved(this.normalize(m)));
        if (remaining.length === members.length) return node;
        return this.makeUnion(remaining);
    }

    private literalNames(node: TypeNode): string[] {
        const names: string[] = [];
        for (const member of this.unionMembers(node)) {
            if (member.kind === "literal") names.push(String(member.value));
        }

        return names;
    }

    // Evaluation

    /** Evaluate until the outermost part of the type is known. */
    public normalize(node: TypeNode): TypeNode {
        let result = node;
        for (let i = 0; i < maximumDepth; i++) {
            const expanded = this.withDepth(() => this.expand(result));
            if (expanded === result) return result;
            result = expanded;
        }

        return typeScriptError("A type refers to itself without end");
    }

    /** Whether this is a reference to a type that the user has declared. */
    public isDeclaredReference(node: TypeNode): node is ReferenceNode {
        return (
            node.kind === "reference" &&
            this.findDeclaration(node) !== undefined
        );
    }

    /**
     * Do one step of evaluation. The result is the same node if there is
     * nothing to evaluate.
     */
    public expand(node: TypeNode): TypeNode {
        switch (node.kind) {
            case "reference":
                return this.expandReference(node);
            case "intersection":
                return node.members.reduce((a, b) => this.intersect(a, b));
            case "keyof":
                return this.expandKeyof(node.target);
            case "indexedAccess":
                return this.expandIndexedAccess(
                    node.target,
                    node.index,
                    node.location,
                );
            case "mapped":
                return this.expandMapped(node);
            case "typeof":
                return this.expandTypeof(node);
            case "template":
                return this.expandTemplate(node.texts, node.types);
            case "unsupported":
                return typeScriptError(
                    `quicktype's TypeScript input does not support ${node.feature}`,
                    node.location,
                );
            default:
                return node;
        }
    }

    private bindTypeArguments(
        declaration: Declaration,
        node: ReferenceNode,
    ): Substitution {
        const substitution = new Map<TypeParameter, TypeNode>();
        declaration.typeParameters.forEach((parameter, i) => {
            const argument =
                node.typeArguments[i] ??
                (parameter.defaultType &&
                    substitute(parameter.defaultType, substitution));
            if (argument === undefined) {
                typeScriptError(
                    `Type '${node.name}' needs a type argument for '${parameter.name}'`,
                    node.location,
                );
            }

            substitution.set(parameter, argument);
        });
        return substitution;
    }

    private expandReference(node: ReferenceNode): TypeNode {
        const found = this.findName(node);
        const declaration = found?.[0].declarations.get(found[1]);
        if (declaration === undefined) {
            return found === undefined
                ? this.expandBuiltin(node)
                : this.expandEnumMember(node, found);
        }

        if (declaration.kind === "enum") {
            return this.makeUnion(
                declaration.members.map((m) =>
                    this.enumMemberType(declaration, m.name),
                ),
            );
        }

        const substitution = this.bindTypeArguments(declaration, node);
        if (declaration.kind === "alias") {
            return substitute(declaration.type, substitution);
        }

        let result: ObjectNode = { kind: "object", properties: [] };
        for (const baseType of declaration.baseTypes) {
            const base = this.normalize(substitute(baseType, substitution));
            if (base.kind === "object") {
                result = this.mergeObjects(result, base, true);
            }
        }

        const body = substitute(declaration.body, substitution) as ObjectNode;
        return this.mergeObjects(result, body, true);
    }

    private enumMemberType(
        declaration: Declaration,
        memberName: string,
    ): TypeNode {
        const member =
            declaration.kind === "enum"
                ? declaration.members.find((m) => m.name === memberName)
                : undefined;
        if (member?.value === undefined) {
            return typeScriptError(
                `Cannot determine the value of '${declaration.name}.${memberName}'`,
                declaration.location,
            );
        }

        return { kind: "literal", value: member.value };
    }

    private expandEnumMember(
        node: ReferenceNode,
        [module, name]: [Module, string],
    ): TypeNode {
        const dot = name.lastIndexOf(".");
        const declaration = module.declarations.get(name.slice(0, dot));
        if (declaration?.kind === "enum") {
            return this.enumMemberType(declaration, name.slice(dot + 1));
        }

        return typeScriptError(
            `'${node.name}' is a value, but is used as a type`,
            node.location,
        );
    }

    private expandKeyof(target: TypeNode): TypeNode {
        const members = this.unionMembers(target).map((m) => this.normalize(m));
        const objects = members.filter(
            (m): m is ObjectNode => m.kind === "object",
        );
        if (objects.length === 0) return keyword("string");

        // Only the properties that all members have are safe to access.
        const [first, ...others] = objects;
        const names = first.properties
            .map((p) => p.name)
            .filter((name) =>
                others.every((o) => o.properties.some((p) => p.name === name)),
            );
        const nodes = names.map(
            (value): TypeNode => ({ kind: "literal", value }),
        );
        if (objects.every((o) => o.indexType !== undefined)) {
            nodes.push(keyword("string"));
        }

        return this.makeUnion(nodes);
    }

    private expandIndexedAccess(
        target: TypeNode,
        index: TypeNode,
        location: Location,
    ): TypeNode {
        const indexes = this.unionMembers(index);
        const results: TypeNode[] = [];
        for (const member of this.unionMembers(target)) {
            const object = this.normalize(member);
            for (const i of indexes) {
                results.push(this.accessIndex(object, i, location));
            }
        }

        return this.makeUnion(results);
    }

    private accessIndex(
        target: TypeNode,
        index: TypeNode,
        location: Location,
    ): TypeNode {
        const name = index.kind === "literal" ? String(index.value) : undefined;
        if (target.kind === "array") return target.elementType;
        if (target.kind === "tuple") {
            if (name === undefined) return this.tupleElementType(target);
            const element = target.elements[Number(name)];
            if (element !== undefined && !element.rest) return element.type;
        }

        if (target.kind === "object") {
            const property = target.properties.find((p) => p.name === name);
            if (property !== undefined) {
                return property.optional
                    ? this.makeUnion([property.type, keyword("undefined")])
                    : property.type;
            }

            if (target.indexType !== undefined) return target.indexType;
        }

        if (isKeyword(target, "any", "unknown")) return target;
        return typeScriptError(
            name === undefined
                ? "Cannot determine the type of this indexed access"
                : `Property '${name}' does not exist`,
            location,
        );
    }

    /** The type of all elements of a tuple together. */
    public tupleElementType(tuple: TypeNode & { kind: "tuple" }): TypeNode {
        return this.makeUnion(
            tuple.elements.map((e) => {
                if (!e.rest) return e.type;
                const rest = this.normalize(e.type);
                if (rest.kind === "array") return rest.elementType;
                return rest.kind === "tuple"
                    ? this.tupleElementType(rest)
                    : rest;
            }),
        );
    }

    private expandTypeof(node: TypeNode & { kind: "typeof" }): TypeNode {
        // `typeof variable.property`: find the longest prefix that is a name.
        const path = node.name.split(".");
        for (let length = path.length; length > 0; length--) {
            const name = path.slice(0, length).join(".");
            const found = this.findName({ name, scope: node.scope });
            if (found === undefined) continue;

            const [module, qualifiedName] = found;
            const declaration = module.declarations.get(qualifiedName);
            let result = module.variables.get(qualifiedName);
            if (result === undefined && declaration?.kind === "enum") {
                result = {
                    kind: "object",
                    properties: declaration.members.map((m) => ({
                        name: m.name,
                        optional: false,
                        type: this.enumMemberType(declaration, m.name),
                    })),
                };
            }

            if (result === undefined) break;
            for (const value of path.slice(length)) {
                result = {
                    kind: "indexedAccess",
                    index: { kind: "literal", value },
                    location: node.location,
                    target: result,
                };
            }

            return result;
        }

        return typeScriptError(
            `Cannot determine the type of '${node.name}'`,
            node.location,
        );
    }

    private expandTemplate(texts: string[], types: TypeNode[]): TypeNode {
        let results = [texts[0]];
        for (let i = 0; i < types.length; i++) {
            const members = this.unionMembers(types[i]);
            const values: string[] = [];
            for (const member of members) {
                // We can't represent patterns such as `${number}px`.
                if (member.kind !== "literal") return keyword("string");
                values.push(String(member.value));
            }

            const extended: string[] = [];
            for (const prefix of results) {
                for (const value of values) {
                    extended.push(prefix + value + texts[i + 1]);
                }
            }

            results = extended;
        }

        return this.makeUnion(
            results.map((value): TypeNode => ({ kind: "literal", value })),
        );
    }

    private expandMapped(node: MappedNode): TypeNode {
        // Mapping over `keyof T` preserves which properties are optional.
        const source =
            node.constraint.kind === "keyof"
                ? this.normalize(node.constraint.target)
                : undefined;
        if (source?.kind === "array" && node.nameType === undefined) {
            // Mapping over an array maps its elements.
            const element = new Map([
                [node.parameter, keyword("number")],
            ]) as Substitution;
            return {
                kind: "array",
                elementType: substitute(node.valueType, element),
            };
        }

        const result: ObjectNode = { kind: "object", properties: [] };
        for (const key of this.unionMembers(node.constraint)) {
            const substitution: Substitution = new Map([[node.parameter, key]]);
            let type = substitute(node.valueType, substitution);
            const names =
                node.nameType === undefined
                    ? [key]
                    : this.unionMembers(
                          substitute(node.nameType, substitution),
                      );
            const original =
                source?.kind === "object" && key.kind === "literal"
                    ? source.properties.find((p) => p.name === key.value)
                    : undefined;
            const isRequired = node.optional === "remove";
            if (isRequired) type = this.removeUndefined(type);

            for (const name of names) {
                if (name.kind === "literal") {
                    result.properties.push({
                        documentation: original?.documentation,
                        name: String(name.value),
                        optional:
                            node.optional === "add" ||
                            (!isRequired && original?.optional === true),
                        type,
                    });
                } else {
                    result.indexType = type;
                }
            }
        }

        return result;
    }

    private removeUndefined(node: TypeNode): TypeNode {
        return this.removeMembers(node, (n) =>
            isKeyword(n, "undefined", "void"),
        );
    }

    // Intersections

    private mergeObjects(
        left: ObjectNode,
        right: ObjectNode,
        isOverride: boolean,
    ): ObjectNode {
        const properties = new Map<string, Property>();
        for (const property of left.properties) {
            properties.set(property.name, property);
        }

        for (const property of right.properties) {
            const existing = properties.get(property.name);
            if (existing === undefined || isOverride) {
                properties.set(property.name, property);
                continue;
            }

            const isSame =
                this.typeKey(existing.type) === this.typeKey(property.type);
            properties.set(property.name, {
                ...property,
                documentation: existing.documentation ?? property.documentation,
                optional: existing.optional && property.optional,
                type: isSame
                    ? property.type
                    : {
                          kind: "intersection",
                          members: [existing.type, property.type],
                      },
            });
        }

        return {
            kind: "object",
            indexType: right.indexType ?? left.indexType,
            properties: Array.from(properties.values()),
        };
    }

    private intersect(left: TypeNode, right: TypeNode): TypeNode {
        const results: TypeNode[] = [];
        const rightMembers = this.unionMembers(right);
        for (const l of this.unionMembers(left)) {
            for (const r of rightMembers) {
                results.push(
                    this.intersectMembers(this.normalize(l), this.normalize(r)),
                );
            }
        }

        return this.makeUnion(results);
    }

    private intersectMembers(left: TypeNode, right: TypeNode): TypeNode {
        if (isKeyword(left, "any", "unknown")) return right;
        if (isKeyword(right, "any", "unknown")) return left;
        if (left.kind === "object" && right.kind === "object") {
            const merged = this.mergeObjects(left, right, false);
            // Different literals for the same property, such as the
            // discriminators of two union members, exclude each other.
            const isImpossible = merged.properties.some(
                (p) =>
                    p.type.kind === "intersection" &&
                    !p.optional &&
                    isKeyword(this.normalize(p.type), "never"),
            );
            return isImpossible ? keyword("never") : merged;
        }

        if (this.typeKey(left) === this.typeKey(right)) return left;

        for (const [a, b] of [
            [left, right],
            [right, left],
        ]) {
            // `object & T`, and "branded" types: `string & { brand: "ID" }`
            if (a.kind === "object" || isKeyword(a, "object")) {
                return isNullish(b) ? keyword("never") : b;
            }

            if (a.kind === "literal" && isKeyword(b, typeof a.value)) return a;
        }

        return keyword("never");
    }

    // Built-in types

    private expandBuiltin(node: ReferenceNode): TypeNode {
        const { location, name, typeArguments } = node;

        const argument = (i: number): TypeNode =>
            typeArguments[i] ??
            typeScriptError(
                `Type '${name}' needs ${i + 1} type argument${i === 0 ? "" : "s"}`,
                location,
            );

        const mapProperties = (f: (p: Property) => Property): TypeNode =>
            this.mapUnion(argument(0), (n) =>
                n.kind === "object"
                    ? { ...n, properties: n.properties.map(f) }
                    : n,
            );

        const filterProperties = (isKept: (name: string) => boolean) =>
            this.mapUnion(argument(0), (n) =>
                n.kind === "object"
                    ? {
                          ...n,
                          properties: n.properties.filter((p) =>
                              isKept(p.name),
                          ),
                      }
                    : n,
            );

        const mapString = (f: (s: string) => string): TypeNode =>
            this.mapUnion(argument(0), (n) =>
                n.kind === "literal"
                    ? { kind: "literal", value: f(String(n.value)) }
                    : keyword("string"),
            );

        switch (name) {
            case "Array":
            case "ReadonlyArray":
                return { kind: "array", elementType: argument(0) };
            case "Map":
            case "ReadonlyMap":
                return {
                    kind: "object",
                    indexType: argument(1),
                    properties: [],
                };
            case "Date":
                return node;
            case "String":
            case "Number":
            case "Boolean":
                return keyword(
                    name.toLowerCase() as "string" | "number" | "boolean",
                );
            case "Object":
                return keyword("object");
            case "Function":
                return { kind: "function" };
            case "Readonly":
                return argument(0);
            case "NoInfer":
                return argument(0);
            case "Partial":
                return mapProperties((p) => ({ ...p, optional: true }));
            case "Required":
                return mapProperties((p) => ({
                    ...p,
                    optional: false,
                    type: p.optional ? this.removeUndefined(p.type) : p.type,
                }));
            case "Pick": {
                const names = new Set(this.literalNames(argument(1)));
                return filterProperties((n) => names.has(n));
            }

            case "Omit": {
                const names = new Set(this.literalNames(argument(1)));
                return filterProperties((n) => !names.has(n));
            }

            case "Record":
                return {
                    kind: "mapped",
                    constraint: argument(0),
                    optional: "keep",
                    parameter: { name: "K" },
                    valueType: argument(1),
                };
            case "NonNullable":
                return this.removeMembers(argument(0), isNullish);
            case "Exclude": {
                const isExcluded = this.assignabilityTest(argument(1));
                return this.removeMembers(argument(0), isExcluded);
            }

            case "Extract": {
                const isExtracted = this.assignabilityTest(argument(1));
                return this.removeMembers(argument(0), (n) => !isExtracted(n));
            }

            case "Uppercase":
                return mapString((s) => s.toUpperCase());
            case "Lowercase":
                return mapString((s) => s.toLowerCase());
            case "Capitalize":
                return mapString((s) => s.charAt(0).toUpperCase() + s.slice(1));
            case "Uncapitalize":
                return mapString((s) => s.charAt(0).toLowerCase() + s.slice(1));
            default:
                break;
        }

        const advice = unsupportedBuiltins.get(name);
        if (advice !== undefined) {
            return typeScriptError(
                `quicktype's TypeScript input does not support '${this.describe(node)}' - ${advice}`,
                location,
            );
        }

        if (/^(?:ReturnType|Parameters|Awaited|InstanceType)$/.test(name)) {
            return typeScriptError(
                `quicktype's TypeScript input does not support '${name}'`,
                location,
            );
        }

        return typeScriptError(`Cannot find name '${name}'`, location);
    }

    /** Whether types can be assigned to `target`, for `Exclude`. */
    private assignabilityTest(target: TypeNode): (node: TypeNode) => boolean {
        const targets = this.unionMembers(target).map((t) => this.normalize(t));
        return (node) => targets.some((t) => this.isAssignable(node, t));
    }

    private isAssignable(node: TypeNode, target: TypeNode): boolean {
        return this.withDepth(() => {
            if (isKeyword(target, "any", "unknown")) return true;
            if (this.typeKey(node) === this.typeKey(target)) return true;
            if (node.kind === "literal") {
                return isKeyword(target, typeof node.value);
            }

            if (isKeyword(target, "object")) {
                return /^(?:object|array|tuple|function|reference)$/.test(
                    node.kind,
                );
            }

            if (node.kind === "array" && target.kind === "array") {
                return this.isEveryAssignable(
                    node.elementType,
                    target.elementType,
                );
            }

            if (node.kind !== "object" || target.kind !== "object") {
                return false;
            }

            return target.properties.every((expected) => {
                const actual = node.properties.find(
                    (p) => p.name === expected.name,
                );
                if (actual === undefined) return expected.optional;
                if (actual.optional && !expected.optional) return false;
                return this.isEveryAssignable(actual.type, expected.type);
            });
        });
    }

    private isEveryAssignable(node: TypeNode, target: TypeNode): boolean {
        const isAssignable = this.assignabilityTest(target);
        return this.unionMembers(node).every((n) =>
            isAssignable(this.normalize(n)),
        );
    }
}
