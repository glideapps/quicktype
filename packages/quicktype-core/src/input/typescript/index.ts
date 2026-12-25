import type { JSONSchemaSourceData } from "../JSONSchemaInput.js";

import type { Declaration, Module, ReferenceNode } from "./AST.js";
import { typeScriptError } from "./errors.js";
import {
    Resolver,
    type TypeScriptImportResolver,
    type TypeScriptSource,
    isAbsentInJSON,
} from "./Resolver.js";
import { type Schema, SchemaGenerator } from "./SchemaGenerator.js";

export type { TypeScriptImportResolver, TypeScriptSource };

const topLevelMarker = "#TopLevel";

function referenceTo(module: Module, declaration: Declaration): ReferenceNode {
    return {
        kind: "reference",
        location: declaration.location,
        name: declaration.name,
        scope: { module, namespace: "" },
        typeArguments: [],
    };
}

/**
 * Convert the types declared in TypeScript files to a JSON Schema, which can
 * be added to a `JSONSchemaInput`.
 *
 * All types in the files become top-level types, unless some of them have
 * `#TopLevel` in their documentation.
 *
 * `resolveImport` is needed only if the files import types from other files.
 */
export function schemaForTypeScript(
    sources: readonly TypeScriptSource[],
    resolveImport?: TypeScriptImportResolver,
): JSONSchemaSourceData {
    const resolver = new Resolver(sources, resolveImport);
    const generator = new SchemaGenerator(resolver);

    let defaultName: string | undefined;
    for (const module of resolver.modules) {
        module.declarations.forEach((declaration) => {
            // Generic types are only added where they're used.
            const isGeneric = declaration.typeParameters.some(
                (p) => p.defaultType === undefined,
            );
            if (isGeneric) return;

            const reference = referenceTo(module, declaration);
            // JSON can't represent functions.
            const type = resolver.removeMembers(reference, isAbsentInJSON);
            if (isAbsentInJSON(type)) return;

            const name = generator.addDefinition(declaration, reference);
            if (declaration.name === module.defaultExport) {
                defaultName ??= name;
            }
        });
    }

    if (generator.definitions.size === 0) {
        return typeScriptError(
            "There are no types to convert. Declare an interface, a type, a class, or an enum",
        );
    }

    const definitions: { [name: string]: Schema } = Object.create(null);
    const uris: string[] = [];
    let topLevelName = defaultName;
    generator.definitions.forEach((schema, name) => {
        const { description } = schema;
        definitions[name] = schema;
        if (typeof description !== "string") return;
        if (!description.includes(topLevelMarker)) return;

        definitions[name] = {
            ...schema,
            description: description.replace(topLevelMarker, ""),
        };
        uris.push(`#/definitions/${name}`);
        topLevelName ??= name;
    });

    if (defaultName !== undefined && definitions.default === undefined) {
        definitions.default = {
            $ref: `#/definitions/${defaultName}`,
        };
    }

    return {
        schema: JSON.stringify({
            $schema: "http://json-schema.org/draft-07/schema#",
            definitions,
        }),
        name: topLevelName ?? "",
        uris: uris.length === 0 ? ["#/definitions/"] : uris,
        isConverted: true,
    };
}
