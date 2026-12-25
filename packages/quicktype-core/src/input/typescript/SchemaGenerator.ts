import type {
    Declaration,
    ObjectNode,
    ReferenceNode,
    TypeNode,
    UnionNode,
} from "./AST.js";
import { parseDocumentation } from "./documentation.js";
import { typeScriptError } from "./errors.js";
import { type Resolver, isAbsentInJSON } from "./Resolver.js";

export interface Schema {
    [keyword: string]: unknown;
}

// Generic types that contain ever larger instances of themselves would
// otherwise never end.
const maximumGenericDepth = 50;

function describeForName(node: TypeNode): string {
    switch (node.kind) {
        case "keyword":
            return node.name.charAt(0).toUpperCase() + node.name.slice(1);
        case "literal":
            return String(node.value).replace(/[^\w]+/g, "_");
        case "reference":
            return nameForInstance(node.name, node.typeArguments);
        case "array":
            return `${describeForName(node.elementType)}Array`;
        case "union":
            return node.members.map(describeForName).join("Or");
        default:
            return "";
    }
}

/** `Page<User>` becomes `PageUser`. */
function nameForInstance(name: string, typeArguments: TypeNode[]): string {
    return name + typeArguments.map(describeForName).join("");
}

function withDocumentation(
    schema: Schema,
    comment: string | undefined,
): Schema {
    const documentation = parseDocumentation(comment);
    const { isNullable, itemKeywords, keywords } = documentation;
    let result: Schema = { ...schema, ...keywords };
    if (Object.keys(itemKeywords).length > 0 && schema.type === "array") {
        const items = schema.items as Schema;
        result.items = { ...items, ...itemKeywords };
    }

    if (isNullable) {
        const { description, ...rest } = result;
        result = { anyOf: [rest, { type: "null" }] };
        if (description !== undefined) result.description = description;
    }

    return result;
}

/** Converts declarations into the `definitions` of a JSON Schema. */
export class SchemaGenerator {
    private readonly _definitions: Map<string, Schema> = new Map();

    private readonly _namesByTypeKey: Map<string, string> = new Map();

    // Keys of the types without a declaration that we're currently converting.
    private readonly _unfinished: Set<string> = new Set();

    private _genericDepth = 0;

    public constructor(private readonly _resolver: Resolver) {}

    public get definitions(): ReadonlyMap<string, Schema> {
        return this._definitions;
    }

    private uniqueName(baseName: string): string {
        let name = baseName;
        for (let i = 2; this._definitions.has(name); i++) {
            name = `${baseName}${i}`;
        }

        return name;
    }

    /** Add a type to the definitions. The result is its name there. */
    public addDefinition(
        declaration: Declaration,
        reference: ReferenceNode,
    ): string {
        const key = this._resolver.typeKey(reference);
        const existing = this._namesByTypeKey.get(key);
        if (existing !== undefined) return existing;

        const name = this.uniqueName(
            nameForInstance(declaration.name, reference.typeArguments),
        );

        // Recursive types refer to the definition before it's finished.
        this._namesByTypeKey.set(key, name);
        this._definitions.set(name, {});

        const isGeneric = reference.typeArguments.length > 0;
        if (isGeneric) this._genericDepth += 1;
        if (this._genericDepth > maximumGenericDepth) {
            typeScriptError(
                `Type '${declaration.name}' contains itself with ever larger type arguments`,
                declaration.location,
            );
        }

        // `type UserPage = Page<User>` gives `Page<User>` a better name than we
        // could.
        const target = this._resolver.expand(reference);
        const targetDeclaration =
            target.kind === "reference" && target.typeArguments.length > 0
                ? this._resolver.findDeclaration(target)
                : undefined;
        let schema: Schema;
        if (
            target.kind === "reference" &&
            targetDeclaration !== undefined &&
            !this._namesByTypeKey.has(this._resolver.typeKey(target))
        ) {
            this._namesByTypeKey.set(this._resolver.typeKey(target), name);
            schema = this.definitionSchema(targetDeclaration, target);
        } else {
            schema = this.definitionSchema(declaration, reference);
        }

        if (isGeneric) this._genericDepth -= 1;

        const title = schema.$ref === undefined ? { title: name } : {};
        this._definitions.set(
            name,
            withDocumentation(
                { ...schema, ...title },
                declaration.documentation,
            ),
        );
        return name;
    }

    private definitionSchema(
        declaration: Declaration,
        reference: ReferenceNode,
    ): Schema {
        const schema = this.schemaFor(this._resolver.expand(reference));
        if (declaration.kind !== "enum") return schema;

        const { members } = declaration;
        if (members.some((m) => typeof m.value !== "string")) return schema;
        const accessorNames: { [value: string]: string } = Object.create(null);
        for (const { name, value } of members) {
            accessorNames[String(value)] = name;
        }

        return { ...schema, "qt-accessors": accessorNames };
    }

    private schemaFor(node: TypeNode): Schema {
        switch (node.kind) {
            case "keyword":
                switch (node.name) {
                    case "any":
                    case "unknown":
                        return {};
                    case "bigint":
                        return { type: "number" };
                    case "object":
                        return { type: "object", additionalProperties: true };
                    case "never":
                    case "symbol":
                    case "undefined":
                    case "void":
                        return { type: "null" };
                    default:
                        return { type: node.name };
                }

            case "literal":
                return { type: typeof node.value, enum: [node.value] };
            case "function":
                return { type: "null" };
            case "array":
                return {
                    type: "array",
                    items: this.schemaFor(node.elementType),
                };
            case "tuple": {
                const { elements } = node;
                const fixed = elements.filter((e) => !e.rest);
                const schema: Schema = {
                    type: "array",
                    items: this.schemaFor(
                        this._resolver.tupleElementType(node),
                    ),
                    minItems: fixed.filter((e) => !e.optional).length,
                };
                if (fixed.length === elements.length) {
                    schema.maxItems = elements.length;
                }

                return schema;
            }

            case "object":
                return this.objectSchema(node);
            case "union":
                return this.unionSchema(node);
            case "reference": {
                const declaration = this._resolver.findDeclaration(node);
                if (declaration !== undefined) {
                    const name = this.addDefinition(declaration, node);
                    return {
                        $ref: `#/definitions/${name}`,
                    };
                }

                return this.evaluatedSchema(node);
            }

            default:
                return this.evaluatedSchema(node);
        }
    }

    /**
     * The schema for a type that must be evaluated, such as `Partial<T>`.
     *
     * Such types don't have names, so they usually don't need a definition,
     * unless they contain themselves.
     */
    private evaluatedSchema(node: TypeNode): Schema {
        const expanded = this._resolver.expand(node);
        // `Date` is the only built-in type that stays a reference.
        if (expanded === node) return { type: "string", format: "date-time" };

        const key = this._resolver.typeKey(node);
        let name = this._namesByTypeKey.get(key);
        if (name === undefined && this._unfinished.has(key)) {
            name = this.uniqueName(describeForName(node) || "Recursive");
            this._namesByTypeKey.set(key, name);
            this._definitions.set(name, {});
        }

        if (name !== undefined) return { $ref: `#/definitions/${name}` };

        this._unfinished.add(key);
        const schema = this.schemaFor(expanded);
        this._unfinished.delete(key);
        name = this._namesByTypeKey.get(key);
        if (name === undefined) return schema;

        this._definitions.set(name, { ...schema, title: name });
        return { $ref: `#/definitions/${name}` };
    }

    private objectSchema(node: ObjectNode): Schema {
        const properties: { [name: string]: Schema } = Object.create(null);
        const required: string[] = [];
        const order: string[] = [];
        for (const property of node.properties) {
            const { defaultValue, documentation, name, optional } = property;
            if (parseDocumentation(documentation).isIgnored) continue;

            const type = this._resolver.removeMembers(
                property.type,
                isAbsentInJSON,
            );
            if (isAbsentInJSON(type)) continue;

            let schema = this.schemaFor(type);
            if (defaultValue !== undefined) {
                schema = { ...schema, default: defaultValue };
            }

            properties[name] = withDocumentation(schema, documentation);
            order.push(name);
            if (!optional && type === property.type) required.push(name);
        }

        return {
            type: "object",
            properties,
            required,
            additionalProperties:
                node.indexType === undefined
                    ? false
                    : this.schemaFor(node.indexType),
            quicktypePropertyOrder: order,
        };
    }

    private unionSchema(node: UnionNode): Schema {
        const schemas: Schema[] = [];
        const literals = new Map<string, Schema & { enum: unknown[] }>();
        const add = (member: TypeNode): void => {
            if (member.kind === "union") {
                member.members.forEach(add);
                return;
            }

            if (member.kind === "literal") {
                const type = typeof member.value;
                const existing = literals.get(type);
                if (existing === undefined) {
                    const schema = { type, enum: [member.value] };
                    literals.set(type, schema);
                    schemas.push(schema);
                } else if (existing.enum.indexOf(member.value) < 0) {
                    existing.enum.push(member.value);
                }

                return;
            }

            if (!isAbsentInJSON(member)) schemas.push(this.schemaFor(member));
        };
        add(node);

        const results = schemas.map((s) =>
            s.type === "boolean" && Array.isArray(s.enum) && s.enum.length === 2
                ? { type: "boolean" }
                : s,
        );
        if (results.some((s) => Object.keys(s).length === 0)) return {};
        return results.length === 1 ? results[0] : { anyOf: results };
    }
}
