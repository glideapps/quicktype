import { InputData, JSONSchemaInput, quicktype } from "quicktype-core";
import { describe, expect, test } from "vitest";

// Regression tests for issue #3668: a `const` combined with an array-valued
// `type` used to compare the type name against the array and drop every case,
// which failed generation with an empty-union error.

async function generate(
    schema: object,
    lang: "javascript" | "typescript",
): Promise<string> {
    const schemaInput = new JSONSchemaInput(undefined);
    await schemaInput.addSource({
        name: "TopLevel",
        schema: JSON.stringify(schema),
    });
    const inputData = new InputData();
    inputData.addInput(schemaInput);

    const result = await quicktype({
        inputData,
        lang,
        rendererOptions:
            lang === "typescript" ? { "just-types": "true" } : undefined,
    });
    return result.lines.join("\n");
}

function kindSchema(type: unknown): object {
    return {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
        properties: {
            kind: { type, const: "widget" },
        },
        required: ["kind"],
        additionalProperties: false,
    };
}

function propertySchema(property: object): object {
    return {
        type: "object",
        properties: { value: property },
        required: ["value"],
        additionalProperties: false,
    };
}

describe("JSON Schema const with array-valued type (issue #3668)", () => {
    test.each([
        ["string", "null"],
        ["string"],
        ["null", "string"],
    ])('type %j + const "widget" matches scalar type "string"', async (...type) => {
        const arrayOutput = await generate(kindSchema(type), "typescript");
        const scalarOutput = await generate(kindSchema("string"), "typescript");

        expect(arrayOutput).toBe(scalarOutput);
        expect(arrayOutput).toContain('export type Kind = "widget"');
    });

    test.each([
        [
            { type: ["integer", "null"], const: 5 },
            { type: "integer", const: 5 },
        ],
        [
            { type: ["number", "null"], const: 3.5 },
            { type: "number", const: 3.5 },
        ],
        [
            { type: ["boolean", "null"], const: true },
            { type: "boolean", const: true },
        ],
        [
            { type: ["null"], const: null },
            { type: "null", const: null },
        ],
    ])("primitive const %j matches the equivalent scalar type", async (arrayProperty, scalarProperty) => {
        const arrayOutput = await generate(
            propertySchema(arrayProperty),
            "typescript",
        );
        const scalarOutput = await generate(
            propertySchema(scalarProperty),
            "typescript",
        );

        expect(arrayOutput).toBe(scalarOutput);
    });

    test.each([
        { type: ["integer", "null"], const: "widget" },
        { type: ["boolean"], const: "widget" },
        { type: ["integer"], const: 3.5 },
    ])("impossible intersection %j still fails", async (property) => {
        await expect(
            generate(propertySchema(property), "typescript"),
        ).rejects.toThrow(
            "Trying to make an empty union - do you have an impossible type in your schema?",
        );
    });

    test("generated JS validator accepts widget and rejects gadget and null", async () => {
        const source = await generate(
            kindSchema(["string", "null"]),
            "javascript",
        );
        const module = { exports: {} as Record<string, CallableFunction> };
        new Function("module", source)(module);

        expect(module.exports.toTopLevel('{"kind":"widget"}')).toEqual({
            kind: "widget",
        });
        expect(() => module.exports.toTopLevel('{"kind":"gadget"}')).toThrow();
        expect(() => module.exports.toTopLevel('{"kind":null}')).toThrow();
    });
});
