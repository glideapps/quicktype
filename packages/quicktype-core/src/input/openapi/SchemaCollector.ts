import {
    type Document,
    type Documents,
    type Node,
    child,
    children,
    nodeKey,
    objectIn,
    refIn,
} from "./Documents.js";

/** A schema that gets its own definition in the output. */
export interface Definition {
    readonly name: string;
    readonly node: Node;
}

const methods = [
    "get",
    "put",
    "post",
    "delete",
    "options",
    "head",
    "patch",
    "trace",
    "query",
];

// Keys in JSON pointers that say nothing about the schema they lead to.
const structuralKeys = new Set([
    "additionalProperties",
    "allOf",
    "anyOf",
    "components",
    "content",
    "definitions",
    "items",
    "oneOf",
    "properties",
    "schema",
    "schemas",
    "$defs",
]);

function nameForNode({ document, path }: Node): string {
    const keys = path.filter(
        (key) => !structuralKeys.has(key) && !/^\d+$/.test(key),
    );
    if (keys.length > 0) return keys.join("_");

    // The schema is a whole file.
    const file = document.address?.split(/[/\\]/).pop() ?? "";
    return file.replace(/\.\w+$/, "");
}

function withSuffix(name: string, suffix: string, pattern: RegExp): string {
    return pattern.test(name) ? name : `${name}_${suffix}`;
}

/** Finds the schemas in API descriptions, and gives them names. */
export class SchemaCollector {
    private readonly _definitions = new Map<string, Definition>();

    private readonly _names = new Set<string>();

    public constructor(private readonly _documents: Documents) {}

    /** More can be added while iterating. */
    public get definitions(): Iterable<Definition> {
        return this._definitions.values();
    }

    public get size(): number {
        return this._definitions.size;
    }

    /**
     * Get the definition for a schema. If it doesn't have one already, make
     * one.
     */
    public define(node: Node, preferredName?: string): Definition {
        const key = nodeKey(node);
        const existing = this._definitions.get(key);
        if (existing !== undefined) return existing;

        // The names are part of URIs, so they can't have special characters.
        const base =
            (preferredName ?? nameForNode(node))
                .replace(/[^\p{L}\p{N}_.-]+/gu, "_")
                .replace(/^_+|_+$/g, "") || "Type";
        let name = base;
        for (let i = 2; this._names.has(name); i++) {
            name = `${base}_${i}`;
        }

        this._names.add(name);
        const definition = { name, node };
        this._definitions.set(key, definition);
        return definition;
    }

    /** Add the schemas that have names in the document. */
    public addNamedSchemas(document: Document): void {
        const root: Node = { document, path: [], value: document.root };
        const components = child(root, "components");
        const schemas =
            components === undefined
                ? child(root, "definitions")
                : child(components, "schemas");
        for (const [name, node] of children(schemas)) {
            this.define(node, name);
        }
    }

    /**
     * Add the schemas of requests and responses that don't have names in the
     * document.
     */
    public async addRequestsAndResponses(document: Document): Promise<void> {
        const root: Node = { document, path: [], value: document.root };
        // In Swagger 2.0 these are not in `components`.
        const components = child(root, "components") ?? root;

        const responses = children(child(components, "responses"));
        for (const [name, node] of responses) {
            await this.addBody(
                node,
                withSuffix(name, "response", /response$/i),
            );
        }

        const requests = [
            ...children(child(components, "requestBodies")),
            ...children(child(components, "parameters")),
        ];
        for (const [name, node] of requests) {
            await this.addBody(
                node,
                withSuffix(name, "request", /(request|body|input)$/i),
            );
        }

        await this.addPathItems(child(root, "paths"));
        await this.addPathItems(child(root, "webhooks"));
    }

    private async addPathItems(items: Node | undefined): Promise<void> {
        for (const [path, item] of children(items)) {
            // Extensions can have any value.
            if (path.startsWith("x-")) continue;

            const pathItem = await this._documents.follow(item);
            await this.addParameters(pathItem, path);
            for (const method of methods) {
                const operation = child(pathItem, method);
                if (operation === undefined) continue;

                // This isn't in the specification, but it's popular.
                await this.addOperation(
                    await this._documents.follow(operation),
                    `${method}_${path}`,
                );
            }
        }
    }

    private async addOperation(
        operation: Node,
        defaultName: string,
    ): Promise<void> {
        const { operationId } = objectIn(operation);
        const name =
            typeof operationId === "string" && operationId !== ""
                ? operationId
                : defaultName;

        await this.addParameters(operation, name);
        const requestBody = child(operation, "requestBody");
        if (requestBody !== undefined) {
            await this.addBody(requestBody, `${name}_request`);
        }

        const responses = children(child(operation, "responses"));
        const successes = responses.filter(([status]) => /^2/.test(status));
        for (const [status, response] of responses) {
            if (status.startsWith("x-")) continue;

            const isTheSuccess =
                successes.length === 1
                    ? status === successes[0][0]
                    : responses.length === 1;
            await this.addBody(
                response,
                isTheSuccess
                    ? `${name}_response`
                    : `${name}_${status}_response`,
            );
        }

        for (const [, callback] of children(child(operation, "callbacks"))) {
            await this.addPathItems(await this._documents.follow(callback));
        }
    }

    /** In Swagger 2.0, the request body is a parameter. */
    private async addParameters(node: Node, name: string): Promise<void> {
        const parameters = child(node, "parameters");
        if (!Array.isArray(parameters?.value)) return;

        for (let i = 0; i < parameters.value.length; i++) {
            const parameter = child(parameters, i.toString());
            if (parameter === undefined) continue;
            await this.addBody(parameter, `${name}_request`);
        }
    }

    private async addBody(reference: Node, name: string): Promise<void> {
        // What the reference refers to is added where it is in this document.
        if (refIn(reference.value)?.startsWith("#") === true) return;

        const node = await this._documents.follow(reference);
        const { in: location } = objectIn(node);
        if (location !== undefined && location !== "body") return;

        const media = children(child(node, "content")).find(([type]) =>
            /^(\*\/\*|application\/\*|(application|text)\/([^;]*\+)?json)\s*(;|$)/i.test(
                type,
            ),
        );
        const schema = child(media === undefined ? node : media[1], "schema");
        if (schema !== undefined && this.needsName(schema)) {
            this.define(schema, name);
        }
    }

    /** Whether a type for the schema has more than a type we already have. */
    private needsName(schema: Node): boolean {
        const { $ref, properties, allOf, oneOf, anyOf } = objectIn(schema);
        if ($ref !== undefined) return false;
        if (oneOf !== undefined || anyOf !== undefined) return true;
        if (properties !== undefined) return true;
        if (Array.isArray(allOf)) {
            const first = child(child(schema, "allOf") as Node, "0");
            return (
                allOf.length > 1 ||
                (first !== undefined && this.needsName(first))
            );
        }

        const element =
            child(schema, "items") ?? child(schema, "additionalProperties");
        return element !== undefined && this.needsName(element);
    }
}
