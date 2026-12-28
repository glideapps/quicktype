import { setFilter } from "collection-utils";
import * as YAML from "yaml";

import { type Name, type Namer, funPrefixNamer } from "../../Naming.js";
import type { RenderContext } from "../../Renderer.js";
import type { OptionValues } from "../../RendererOptions/index.js";
import { defined } from "../../support/Support.js";
import type { TargetLanguage } from "../../TargetLanguage.js";
import { discriminatedUnionForMembers } from "../../Type/DiscriminatedUnion.js";
import type { ClassProperty, ObjectType, Type } from "../../Type/index.js";
import {
    type Definition,
    JSONSchemaRenderer,
    type Schema,
} from "../JSONSchema/JSONSchemaRenderer.js";
import { jsonNameStyle } from "../JSONSchema/utils.js";

import type { openAPIOptions } from "./language.js";

// The specification only allows these characters in the names of components.
const namingFunction = funPrefixNamer(
    "namer",
    (original) =>
        jsonNameStyle(original).replace(/[^a-zA-Z0-9._-]/g, "") || "Type",
);

// YAML readers reject these or take them as line breaks, unless they're escaped.
const mustEscape =
    /[\u007f-\u009f\u2028\u2029\ud800-\udfff\ufeff\ufffe\uffff]/gu;

function toYAML(value: unknown): string {
    const document = new YAML.Document(value, {
        aliasDuplicateObjects: false,
        // Many tools still read YAML 1.1, where `no` is a boolean.
        compat: "yaml-1.1",
    });
    YAML.visit(document, {
        Scalar(_key, node) {
            if (
                typeof node.value === "string" &&
                node.value.search(mustEscape) >= 0
            ) {
                // Only these can have escapes.
                node.type = YAML.Scalar.QUOTE_DOUBLE;
            }
        },
    });
    return document
        .toString({ lineWidth: 0 })
        .trimEnd()
        .replace(
            mustEscape,
            (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
        );
}

/** Renders the types as the reusable schemas of an API description. */
export class OpenAPIRenderer extends JSONSchemaRenderer {
    public constructor(
        targetLanguage: TargetLanguage,
        renderContext: RenderContext,
        private readonly _options: OptionValues<typeof openAPIOptions>,
    ) {
        super(targetLanguage, renderContext);
    }

    /** Before version 3.1, there is no `null` type. */
    private get hasNullType(): boolean {
        return !this._options.version.startsWith("3.0");
    }

    protected makeNamedTypeNamer(): Namer {
        return namingFunction;
    }

    private refTo(name: string): string {
        return `#/components/schemas/${name}`;
    }

    protected makeRef(t: Type): Schema {
        return { $ref: this.refTo(this.nameForType(t)) };
    }

    protected addAttributesToSchema(t: Type, schema: Schema): void {
        super.addAttributesToSchema(t, schema);
        // Version 3.0 doesn't allow our own keywords, and they mean nothing
        // to other tools.
        for (const key of Object.keys(schema)) {
            if (key.startsWith("qt-")) delete schema[key];
        }
    }

    protected schemaForType(t: Type): Schema {
        if (t.kind === "null" && !this.hasNullType) {
            return { nullable: true, enum: [null] };
        }

        return super.schemaForType(t);
    }

    protected schemaForProperty(
        o: ObjectType,
        name: string,
        p: ClassProperty,
    ): Schema {
        const schema = super.schemaForProperty(o, name, p);
        const { $ref, ...rest } = schema;
        if (
            $ref === undefined ||
            this.hasNullType ||
            Object.keys(rest).length === 0
        ) {
            return schema;
        }

        // Before version 3.1, everything next to a reference is ignored.
        return { allOf: [{ $ref }], ...rest };
    }

    private makeNullable(schema: Schema): Schema {
        if (!this.hasNullType) {
            // According to the specification, `nullable` needs a `type` next
            // to it. That's impossible for references, so tools don't insist.
            const { $ref, ...rest } = schema;
            return $ref === undefined
                ? { ...schema, nullable: true }
                : { allOf: [{ $ref }], ...rest, nullable: true };
        }

        const nullSchema = { type: "null" };
        if (typeof schema.type === "string") {
            return { ...schema, type: [schema.type, "null"] };
        }

        // The members of a union with a discriminator must all be objects.
        return schema.anyOf === undefined
            ? { anyOf: [schema, nullSchema] }
            : { ...schema, anyOf: [...schema.anyOf, nullSchema] };
    }

    protected makeOneOf(types: ReadonlySet<Type>): Schema {
        const nonNulls = setFilter(types, (t) => t.kind !== "null");
        if (nonNulls.size > 0 && nonNulls.size < types.size) {
            return this.makeNullable(this.makeOneOf(nonNulls));
        }

        const discriminated = discriminatedUnionForMembers(types);
        if (discriminated === undefined) return super.makeOneOf(types);

        const mapping: Record<string, string> = Object.create(null);
        const oneOf = Array.from(types).map((t) => {
            const schema = this.schemaForType(t);
            const value = defined(discriminated.values.get(t as ObjectType));
            mapping[value] = schema.$ref;
            return schema;
        });
        return {
            oneOf,
            discriminator: { propertyName: discriminated.property, mapping },
        };
    }

    protected definitionForObject(o: ObjectType): Schema {
        const { type, properties, required, additionalProperties, ...rest } =
            super.definitionForObject(o, undefined);
        // In the order that people usually write them.
        const schema: Schema = { type, ...rest, properties };
        // Before version 3.1, the list can't be empty.
        if (required?.length > 0) schema.required = required;
        // An object with properties can have others by default.
        if (
            properties === undefined ||
            o.getAdditionalProperties()?.kind !== "any"
        ) {
            schema.additionalProperties = additionalProperties;
        }

        return schema;
    }

    protected makeDefinitions(): Map<string, Definition> {
        const definitions = new Map<string, Definition>();
        this.forEachTopLevel("none", (type: Type, topLevelName: Name) => {
            const name = defined(this.names.get(topLevelName));
            const schema = this.schemaForType(type);
            // Types that have names are below. If more than one top level has
            // the same type, only one of the names is the type's.
            if (schema.$ref !== this.refTo(name)) {
                definitions.set(name, { schema, type });
            }
        });
        for (const [name, { schema, type }] of super.makeDefinitions()) {
            // The name of a schema is its key, so it doesn't need a title.
            const { title: _title, ...rest } = schema;
            definitions.set(name, { schema: rest, type });
        }

        return definitions;
    }

    // Only YAML has comments.
    protected get commentLineStart(): string {
        return "# ";
    }

    private emitLines(lines: readonly string[]): void {
        for (const line of lines) {
            this.emitLine(line);
        }
    }

    protected emitSourceStructure(givenOutputFilename: string): void {
        const titles: string[] = [];
        this.forEachTopLevel("none", (_, name) => {
            titles.push(defined(this.names.get(name)));
        });
        const header = {
            openapi: this._options.version,
            info: {
                title: titles.length === 1 ? titles[0] : "API",
                version: "1.0.0",
            },
            paths: {},
        };

        const isJSON =
            this._options.format === "json" ||
            /\.json$/i.test(givenOutputFilename);
        const linesFor = (value: unknown): string[] => {
            // This turns it into plain values, without `undefined`.
            const json = JSON.stringify(value, undefined, 2);
            return (isJSON ? json : toYAML(JSON.parse(json))).split("\n");
        };

        if (!isJSON) {
            if (this.leadingComments !== undefined) {
                this.emitComments(this.leadingComments);
            } else {
                this.emitUsageGuide(
                    titles.map(
                        (title) => `$ref: "#/components/schemas/${title}"`,
                    ),
                    [],
                    "To use the schemas in your API",
                );
            }

            this.ensureBlankLine();
        }

        const definitions = this.makeDefinitions();
        if (definitions.size === 0) {
            this.emitLines(
                linesFor({ ...header, components: { schemas: {} } }),
            );
            return;
        }

        // The schemas go one by one, so that we know where each is. JSON has
        // one more line before them, and three after.
        const [before, after] = isJSON ? [3, 3] : [2, 0];
        const headerLines = linesFor(header);
        if (isJSON) {
            headerLines.pop();
            headerLines.push(`${headerLines.pop()},`);
        }

        this.emitLines(headerLines);
        this.emitLines(
            isJSON
                ? ['  "components": {', '    "schemas": {']
                : ["components:", "  schemas:"],
        );
        this.iterableForEach(definitions, ([name, definition], position) => {
            const all = linesFor({
                components: { schemas: { [name]: definition.schema } },
            });
            const lines = all.slice(before, all.length - after);
            if (isJSON && position !== "last" && position !== "only") {
                lines.push(`${lines.pop()},`);
            }

            this.emitTypeBlock(definition.type, () => this.emitLines(lines));
        });
        this.emitLines(isJSON ? ["    }", "  }", "}"] : []);
    }
}
