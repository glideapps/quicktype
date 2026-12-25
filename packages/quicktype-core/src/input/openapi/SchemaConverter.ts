import { isStringMap, type StringMap } from "../../support/Support.js";

import {
    type Document,
    type Documents,
    type Node,
    child,
    children,
    objectIn,
    refIn,
} from "./Documents.js";
import type { Definition, SchemaCollector } from "./SchemaCollector.js";

type Schema = StringMap;

// Everything else either has no influence on the types, or needs conversion.
const copiedKeys = [
    "title",
    "description",
    "type",
    "format",
    "enum",
    "const",
    "default",
    "required",
    "minimum",
    "maximum",
    "minLength",
    "maxLength",
    "minItems",
    "maxItems",
    "pattern",
];

const mapKeys = ["properties", "patternProperties"];
const listKeys = ["prefixItems", "allOf", "oneOf", "anyOf"];
const schemaKeys = ["items", "additionalProperties", "unevaluatedProperties"];
const combinatorKeys = ["$ref", "allOf", "oneOf", "anyOf"];

const nullSchema: Schema = { type: "null" };

function definitionRef(name: string): string {
    return `#/definitions/${name}`;
}

function convertEnum({ type, enum: cases }: Schema): unknown {
    if (type !== "string" || !Array.isArray(cases)) return cases;
    // In YAML it's easy to forget the quotes around strings like `1.0`.
    return cases.map((c) =>
        typeof c === "number" || typeof c === "boolean" ? String(c) : c,
    );
}

function makeNullable(schema: Schema): Schema {
    if (combinatorKeys.some((key) => schema[key] !== undefined)) {
        const { title, description, ...rest } = schema;
        const nullable: Schema = { anyOf: [rest, nullSchema] };
        if (title !== undefined) nullable.title = title;
        if (description !== undefined) nullable.description = description;
        return nullable;
    }

    const nullable = { ...schema };
    if (schema.type !== undefined) {
        const types = Array.isArray(schema.type) ? schema.type : [schema.type];
        nullable.type = types.includes("null") ? types : [...types, "null"];
    }

    if (Array.isArray(schema.enum) && !schema.enum.includes(null)) {
        nullable.enum = [...schema.enum, null];
    }

    return nullable;
}

function isNullable({ type, nullable, "x-nullable": x }: Schema): boolean {
    if (nullable === true || x === true) return true;
    return Array.isArray(type) && type.length === 2 && type.includes("null");
}

function withoutNull(schema: Schema): Schema {
    const {
        type,
        enum: cases,
        nullable: _nullable,
        "x-nullable": _x,
        ...rest
    } = schema;
    const result: Schema = rest;
    if (type !== undefined) {
        result.type = Array.isArray(type)
            ? type.find((t) => t !== "null")
            : type;
    }

    if (cases !== undefined) {
        result.enum = Array.isArray(cases)
            ? cases.filter((c) => c !== null)
            : cases;
    }

    return result;
}

interface Discriminated {
    property: string;
    /** The values that the document gives explicitly. */
    values: Set<string>;
}

/** Converts the schemas in API descriptions to one JSON Schema. */
export class SchemaConverter {
    private readonly _discriminated = new Map<string, Discriminated[]>();

    /** The definitions that other schemas extend. */
    private readonly _extended = new Set<string>();

    public constructor(
        private readonly _documents: Documents,
        private readonly _collector: SchemaCollector,
        private readonly _version: string,
    ) {}

    public async convert(): Promise<Schema> {
        const definitions: Schema = Object.create(null);
        for (const { name, node } of this._collector.definitions) {
            // The references to it are nullable instead, so that the name is
            // the name of the type without `null`.
            const value = objectIn(node);
            const schema = await this.convertSchema(
                isNullable(value)
                    ? { ...node, value: withoutNull(value) }
                    : node,
            );
            if (isStringMap(schema)) {
                // Types get their names from the titles, if there are any.
                const { title: _title, ...rest } = schema;
                definitions[name] = rest;
            } else {
                definitions[name] = schema;
            }
        }

        this._discriminated.forEach((discriminated, name) => {
            // The types that extend it have other values.
            if (this._extended.has(name)) return;

            for (const d of discriminated) {
                definitions[name] = this.addDiscriminator(
                    definitions[name],
                    name,
                    d,
                );
            }
        });

        return {
            $schema: "http://json-schema.org/draft-07/schema#",
            definitions,
        };
    }

    private async definitionFor(
        ref: string,
        from: Document,
    ): Promise<Definition> {
        return this._collector.define(await this._documents.resolve(ref, from));
    }

    private async convertSchema(
        node: Node,
        isExtended = false,
    ): Promise<unknown> {
        const { document, value } = node;
        if (typeof value === "boolean") return value;

        const schema = objectIn(node);
        let addNull = isNullable(schema);

        const ref = refIn(schema);
        const result: Schema = {};
        if (ref !== undefined) {
            const definition = await this.definitionFor(ref, document);
            result.$ref = definitionRef(definition.name);
            if (!isExtended && isNullable(objectIn(definition.node))) {
                addNull = true;
            }

            // Before version 3.1, a reference replaces everything next to it.
            // Files that it refers to don't have a version.
            if (/^(2|3\.0)/.test(this._version)) {
                return addNull ? makeNullable(result) : result;
            }
        }

        for (const key of Object.keys(schema)) {
            if (copiedKeys.includes(key) || key.startsWith("qt-")) {
                result[key] = schema[key];
            }
        }

        if (schema.enum !== undefined) {
            result.enum = convertEnum(schema);
        }

        if (schema.type === "file") {
            result.type = "string";
        }

        for (const key of mapKeys) {
            const map = child(node, key);
            if (map === undefined) continue;

            const converted: Schema = Object.create(null);
            for (const [name, property] of children(map)) {
                converted[name] = await this.convertSchema(property);
            }

            result[key] = converted;
        }

        for (const key of listKeys) {
            const list = child(node, key);
            if (!Array.isArray(list?.value)) continue;

            const { length } = list.value;
            const isExtending = key === "allOf" && length > 1;
            result[key] = await this.convertList(list, length, isExtending);
        }

        for (const key of schemaKeys) {
            const nested = child(node, key);
            if (nested === undefined) continue;

            result[key] = Array.isArray(nested.value)
                ? await this.convertList(nested, nested.value.length)
                : await this.convertSchema(nested);
        }

        await this.recordExtended(node);
        await this.recordDiscriminated(node);

        return addNull ? makeNullable(result) : result;
    }

    private async convertList(
        list: Node,
        length: number,
        areExtended = false,
    ): Promise<unknown[]> {
        const result: unknown[] = [];
        for (let i = 0; i < length; i++) {
            result.push(
                await this.convertSchema(
                    child(list, i.toString()) as Node,
                    areExtended,
                ),
            );
        }

        return result;
    }

    private async recordExtended(node: Node): Promise<void> {
        const { allOf } = objectIn(node);
        // With only one, it's just a way to add to a reference.
        if (!Array.isArray(allOf) || allOf.length < 2) return;

        for (const base of allOf) {
            const ref = refIn(base);
            if (ref === undefined) continue;
            const { name } = await this.definitionFor(ref, node.document);
            this._extended.add(name);
        }
    }

    /**
     * Discriminators say which value of a property goes with which member of
     * a union. JSON Schema doesn't have them, but if the members specify those
     * values, quicktype can tell the members apart.
     */
    private async recordDiscriminated(node: Node): Promise<void> {
        const { document } = node;
        const { discriminator, oneOf, anyOf } = objectIn(node);
        const members = oneOf ?? anyOf;
        if (!Array.isArray(members) || !isStringMap(discriminator)) return;

        const { propertyName, mapping } = discriminator;
        if (typeof propertyName !== "string") return;

        const values = new Map<string, Set<string>>();
        for (const member of members) {
            const ref = refIn(member);
            if (ref === undefined) continue;
            const { name } = await this.definitionFor(ref, document);
            values.set(name, new Set());
        }

        if (isStringMap(mapping)) {
            for (const value of Object.keys(mapping)) {
                const target = mapping[value];
                if (typeof target !== "string") continue;

                // It can be the name of a schema instead of a reference.
                const name = /[#/]/.test(target)
                    ? (await this.definitionFor(target, document)).name
                    : target;
                values.get(name)?.add(value);
            }
        }

        values.forEach((memberValues, name) => {
            const all = this._discriminated.get(name) ?? [];
            const existing = all.find((d) => d.property === propertyName);
            if (existing === undefined) {
                all.push({ property: propertyName, values: memberValues });
            } else {
                memberValues.forEach((v) => {
                    existing.values.add(v);
                });
            }

            this._discriminated.set(name, all);
        });
    }

    private addDiscriminator(
        schema: Schema,
        name: string,
        { property, values }: Discriminated,
    ): Schema {
        const properties = isStringMap(schema.properties)
            ? schema.properties
            : {};
        const existing: Schema = isStringMap(properties[property])
            ? properties[property]
            : {};
        const existingValues: unknown[] | undefined =
            existing.const === undefined ? existing.enum : [existing.const];

        // Without a mapping, the value is the name of the schema.
        let cases = values.size > 0 ? Array.from(values) : [name];
        if (existingValues !== undefined) {
            cases = cases.filter((c) => existingValues.includes(c));
            if (cases.length === 0) return schema;
        }

        const { $ref: _ref, const: _const, ...rest } = existing;
        const required = Array.isArray(schema.required) ? schema.required : [];
        return {
            ...schema,
            properties: {
                ...properties,
                [property]: { ...rest, type: "string", enum: cases },
            },
            required: required.includes(property)
                ? required
                : [...required, property],
        };
    }
}
