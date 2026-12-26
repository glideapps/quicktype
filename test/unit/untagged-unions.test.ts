import {
    InputData,
    JSONSchemaInput,
    type LanguageName,
    quicktype,
} from "quicktype-core";
import { describe, expect, test } from "vitest";

async function generate(lang: LanguageName, schema: object): Promise<string> {
    const schemaInput = new JSONSchemaInput(undefined);
    await schemaInput.addSource({
        name: "Asset",
        schema: JSON.stringify(schema),
    });
    const inputData = new InputData();
    inputData.addInput(schemaInput);
    const { lines } = await quicktype({
        inputData,
        lang,
        rendererOptions: { "just-types": true },
    });
    return lines.join("\n");
}

function object(
    properties: Record<string, string>,
    required: string[],
    additionalProperties = false,
): object {
    return {
        type: "object",
        properties: Object.fromEntries(
            Object.entries(properties).map(([name, type]) => [name, { type }]),
        ),
        required,
        additionalProperties,
    };
}

const required = {
    oneOf: [
        object({ id: "integer" }, ["id"]),
        object({ externalId: "string" }, ["externalId"]),
    ],
};

// The fixture tests check that the code works. These check which objects stay
// separate types.
describe("unions of objects without a discriminator", () => {
    test("members with different required properties stay apart", async () => {
        const typescript = await generate("typescript", required);
        expect(typescript).toContain(
            "export type Asset = IDAsset | ExternalIDAsset;",
        );
        expect(typescript).toMatch(/interface IDAsset \{\s+id: number;\s+\}/);

        const python = await generate("python", required);
        expect(python).toMatch(/class IDAsset:\s+id: int\n/);
        expect(python).toMatch(/class ExternalIDAsset:\s+external_id: str\n/);
    });

    test("members that only differ in optional properties", async () => {
        const schema = {
            oneOf: [
                object({ from: "integer" }, []),
                object({ prefix: "string" }, []),
            ],
        };
        expect(await generate("typescript", schema)).toContain(
            "export type Asset = FromAsset | PrefixAsset;",
        );
        // The generated code ignores unknown properties, so the first member
        // would accept every object.
        expect(await generate("python", schema)).toContain("class Asset:");
    });

    test("members that accept each other's objects are merged", async () => {
        const subset = {
            oneOf: [
                object({ id: "integer" }, ["id"]),
                object({ id: "integer", note: "string" }, ["id"]),
            ],
        };
        const open = {
            oneOf: [
                object({ from: "integer" }, [], true),
                object({ prefix: "string" }, [], true),
            ],
        };
        for (const schema of [subset, open]) {
            expect(await generate("typescript", schema)).toContain(
                "export interface Asset {",
            );
        }
    });

    test("the union doesn't take the name of a member", async () => {
        const output = await generate("typescript", {
            ...object({}, ["op"]),
            properties: {
                op: {
                    oneOf: [
                        { $ref: "#/definitions/Foo" },
                        { $ref: "#/definitions/Bar" },
                    ],
                },
            },
            definitions: {
                Foo: object({ foo: "string" }, ["foo"]),
                Bar: object({ bar: "string" }, ["bar"]),
            },
        });
        expect(output).toContain("export type Op = Foo | Bar;");
    });

    test("languages without support merge the members", async () => {
        const output = await generate("swift", required);
        expect(output).toContain("struct Asset");
        expect(output).not.toContain("struct IDAsset");
    });
});
