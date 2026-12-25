import * as YAML from "yaml";

import { errorMessage } from "../../support/Support.js";
import type { JSONSchemaSourceData } from "../JSONSchemaInput.js";
import type { JSONSchemaStore } from "../JSONSchemaStore.js";

import {
    type Document,
    Documents,
    openAPIError,
    versionOf,
} from "./Documents.js";
import { SchemaCollector } from "./SchemaCollector.js";
import { SchemaConverter } from "./SchemaConverter.js";

export interface OpenAPISource {
    /** The file or URL. References to other files are relative to it. */
    address?: string;
    /** JSON or YAML */
    source: string;
}

function hasSupportedVersion(root: unknown): boolean {
    return /^[23](\.|$)/.test(versionOf(root) ?? "");
}

function checkVersion(root: unknown): void {
    const version = versionOf(root);
    if (version === undefined) {
        openAPIError(
            'This is not an OpenAPI document, because it has no "openapi" or "swagger" version',
        );
    }

    if (!hasSupportedVersion(root)) {
        openAPIError(`Version ${version} is not supported. Use 2.0 or 3.x`);
    }
}

function parseDocument(source: string, address: string | undefined): unknown {
    // A byte order mark is not valid in JSON.
    const text = source.replace(/^\uFEFF/, "");
    try {
        // This is a lot faster for big documents.
        return JSON.parse(text);
    } catch {
        // It's YAML, or it has an error, which YAML has the better message for.
    }

    try {
        return YAML.parse(text);
    } catch (e) {
        const where = address === undefined ? "" : `${address}: `;
        return openAPIError(`${where}${errorMessage(e).trim()}`);
    }
}

/** Whether some text is an OpenAPI document, in JSON or YAML. */
export function isOpenAPI(text: string): boolean {
    if (!/^\s*\{/.test(text)) {
        // In YAML, only keys without indentation are at the top level.
        return /^["']?(openapi|swagger)["']?\s*:\s*["']?[23]\b/m.test(text);
    }

    // Don't parse all JSON just to find out.
    if (!/"(openapi|swagger)"\s*:\s*"[23]\b/.test(text)) return false;

    try {
        return hasSupportedVersion(JSON.parse(text));
    } catch {
        return false;
    }
}

/**
 * Convert the schemas in OpenAPI documents, versions 2.0 (also known as
 * Swagger) and 3.x, to a JSON Schema, which can be added to a
 * `JSONSchemaInput`.
 *
 * All schemas that have names become top-level types, as do the schemas of
 * JSON requests and responses that don't have names.
 *
 * `store` is needed only if the documents refer to other files.
 */
export async function schemaForOpenAPI(
    sources: readonly OpenAPISource[],
    store?: JSONSchemaStore,
): Promise<JSONSchemaSourceData> {
    const documents = new Documents(store);
    const collector = new SchemaCollector(documents);

    const roots: Document[] = sources.map(({ source, address }) => {
        const root = parseDocument(source, address);
        checkVersion(root);
        return documents.add(root, address);
    });

    // The schemas that have names in the documents get to keep them.
    for (const root of roots) {
        collector.addNamedSchemas(root);
    }

    for (const root of roots) {
        await collector.addRequestsAndResponses(root);
    }

    if (collector.size === 0) {
        return openAPIError("There are no schemas in the document");
    }

    const converter = new SchemaConverter(
        documents,
        collector,
        versionOf(roots[0]?.root) ?? "",
    );
    return {
        name: "",
        schema: JSON.stringify(await converter.convert()),
        uris: ["#/definitions/"],
        isConverted: true,
    };
}
