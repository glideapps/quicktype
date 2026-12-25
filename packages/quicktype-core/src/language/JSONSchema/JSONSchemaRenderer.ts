import { iterableFirst, mapFirst } from "collection-utils";

import { addDescriptionToSchema } from "../../attributes/Description.js";
import { ConvenienceRenderer } from "../../ConvenienceRenderer.js";
import type { Name, Namer } from "../../Naming.js";
import { defined, panic } from "../../support/Support.js";
import {
    type ClassProperty,
    type EnumType,
    type ObjectType,
    type Type,
    type UnionType,
    transformedStringTypeTargetTypeKindsMap,
} from "../../Type/index.js";
import { matchTypeExhaustive } from "../../Type/TypeUtils.js";

import { namingFunction } from "./utils.js";

export interface Schema {
    // biome-ignore lint/suspicious/noExplicitAny: JSON Schema values are arbitrary JSON
    [name: string]: any;
}

export interface Definition {
    schema: Schema;
    type: Type;
}

export class JSONSchemaRenderer extends ConvenienceRenderer {
    protected makeNamedTypeNamer(): Namer {
        return namingFunction;
    }

    protected namerForObjectProperty(): null {
        return null;
    }

    protected makeUnionMemberNamer(): null {
        return null;
    }

    protected makeEnumCaseNamer(): null {
        return null;
    }

    protected nameForType(t: Type): string {
        return defined(this.names.get(this.nameForNamedType(t)));
    }

    protected makeOneOf(types: ReadonlySet<Type>): Schema {
        const first = iterableFirst(types);
        if (first === undefined) {
            return panic("Must have at least one type for oneOf");
        }

        if (types.size === 1) {
            return this.schemaForType(first);
        }

        return {
            anyOf: Array.from(types).map((t: Type) => this.schemaForType(t)),
        };
    }

    protected makeRef(t: Type): Schema {
        return { $ref: `#/definitions/${this.nameForType(t)}` };
    }

    protected addAttributesToSchema(t: Type, schema: Schema): void {
        const attributes = this.typeGraph.attributeStore.attributesForType(t);
        for (const [kind, attr] of attributes) {
            kind.addToSchema(schema, t, attr);
        }
    }

    protected schemaForType(t: Type): Schema {
        const schema = matchTypeExhaustive<Schema>(
            t,
            (_noneType) => {
                return panic("none type should have been replaced");
            },
            (_anyType) => ({}),
            (_nullType) => ({ type: "null" }),
            (_boolType) => ({ type: "boolean" }),
            (_integerType) => ({ type: "integer" }),
            (_doubleType) => ({ type: "number" }),
            (_stringType) => ({ type: "string" }),
            (arrayType) => ({
                type: "array",
                items: this.schemaForType(arrayType.items),
            }),
            (classType) => this.makeRef(classType),
            (mapType) => this.definitionForObject(mapType, undefined),
            (objectType) => this.makeRef(objectType),
            (enumType) => this.makeRef(enumType),
            (unionType) => {
                if (this.unionNeedsName(unionType)) {
                    return this.makeRef(unionType);
                }

                return this.definitionForUnion(unionType);
            },
            (transformedStringType) => {
                const target = transformedStringTypeTargetTypeKindsMap.get(
                    transformedStringType.kind,
                );
                if (target === undefined) {
                    return panic(
                        `Unknown transformed string type ${transformedStringType.kind}`,
                    );
                }

                return { type: "string", format: target.jsonSchema };
            },
        );
        if (schema.$ref === undefined) {
            this.addAttributesToSchema(t, schema);
        }

        return schema;
    }

    protected schemaForProperty(
        o: ObjectType,
        name: string,
        p: ClassProperty,
    ): Schema {
        const schema = this.schemaForType(p.type);
        if (schema.description === undefined) {
            addDescriptionToSchema(
                schema,
                this.descriptionForClassProperty(o, name),
            );
        }

        return schema;
    }

    protected definitionForObject(
        o: ObjectType,
        title: string | undefined,
    ): Schema {
        let properties: Schema | undefined;
        let required: string[] | undefined;
        if (o.getProperties().size === 0) {
            properties = undefined;
            required = undefined;
        } else {
            // No prototype, so that a property can be named `__proto__`.
            const props: Schema = Object.create(null);
            const req: string[] = [];
            for (const [name, p] of o.getProperties()) {
                props[name] = this.schemaForProperty(o, name, p);
                if (!p.isOptional) {
                    req.push(name);
                }
            }

            properties = props;
            // biome-ignore lint/suspicious/useArraySortCompare: sorting strings; default UTF-16 order is intended
            required = req.sort();
        }

        const additional = o.getAdditionalProperties();
        const additionalProperties =
            additional !== undefined ? this.schemaForType(additional) : false;
        const schema = {
            type: "object",
            additionalProperties,
            properties,
            required,
            title,
        };
        this.addAttributesToSchema(o, schema);
        return schema;
    }

    private definitionForUnion(u: UnionType, title?: string): Schema {
        const oneOf = this.makeOneOf(u.sortedMembers);
        if (title !== undefined) {
            oneOf.title = title;
        }

        this.addAttributesToSchema(u, oneOf);
        return oneOf;
    }

    private definitionForEnum(e: EnumType, title: string): Schema {
        const schema = { type: "string", enum: Array.from(e.cases), title };
        this.addAttributesToSchema(e, schema);
        return schema;
    }

    /** The schemas of the types that have names, by name. */
    protected makeDefinitions(): Map<string, Definition> {
        const definitions = new Map<string, Definition>();
        this.forEachObject("none", (o: ObjectType, name: Name) => {
            const title = defined(this.names.get(name));
            definitions.set(title, {
                schema: this.definitionForObject(o, title),
                type: o,
            });
        });
        this.forEachUnion("none", (u, name) => {
            if (!this.unionNeedsName(u)) return;
            const title = defined(this.names.get(name));
            definitions.set(title, {
                schema: this.definitionForUnion(u, title),
                type: u,
            });
        });
        this.forEachEnum("none", (e, name) => {
            const title = defined(this.names.get(name));
            definitions.set(title, {
                schema: this.definitionForEnum(e, title),
                type: e,
            });
        });

        return definitions;
    }

    protected emitSourceStructure(_givenOutputFilename: string): void {
        // FIXME: Find a good way to do multiple top-levels.  Maybe multiple files?
        const topLevelType =
            this.topLevels.size === 1
                ? this.schemaForType(defined(mapFirst(this.topLevels)))
                : {};
        const schema: Schema = {
            $schema: "http://json-schema.org/draft-06/schema#",
            ...topLevelType,
        };
        const definitions = this.makeDefinitions();

        const stringify = (value: unknown): string =>
            JSON.stringify(value, undefined, "    ");
        if (definitions.size === 0) {
            this.emitMultiline(stringify({ ...schema, definitions: {} }));
            return;
        }

        // The definitions go last, one by one, so that we know where each is.
        this.emitMultiline(
            stringify(schema).replace(/\n\}$/, ',\n    "definitions": {'),
        );
        this.iterableForEach(definitions, ([title, definition], position) => {
            const comma = position === "last" || position === "only" ? "" : ",";
            const { schema: definitionSchema, type } = definition;
            this.indent(() =>
                this.indent(() =>
                    this.emitTypeBlock(type, () =>
                        this.emitMultiline(
                            `${JSON.stringify(title)}: ${stringify(definitionSchema)}${comma}`,
                        ),
                    ),
                ),
            );
        });
        this.indent(() => this.emitLine("}"));
        this.emitLine("}");
    }
}
