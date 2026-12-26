import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
    InputData,
    JSONSchemaInput,
    jsonInputForTargetLanguage,
    quicktype,
} from "quicktype-core";
import { afterAll, describe, expect, test } from "vitest";
import * as YAML from "yaml";

import { main } from "../../src/index.js";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "openapi-output-"));

afterAll(() => {
    fs.rmSync(directory, { recursive: true, force: true });
});

async function generate(
    inputData: InputData,
    version: "3.0" | "3.1" = "3.1",
): Promise<string> {
    const { lines } = await quicktype({
        inputData,
        lang: "openapi",
        rendererOptions: { "openapi-version": version },
    });
    return lines.join("\n");
}

async function schemasFor(schema: unknown, version?: "3.0" | "3.1") {
    const input = new JSONSchemaInput(undefined);
    await input.addSource({ name: "Order", schema: JSON.stringify(schema) });
    const inputData = new InputData();
    inputData.addInput(input);
    const document = YAML.parse(await generate(inputData, version));
    return document.components.schemas;
}

describe("OpenAPI output", () => {
    test("is a YAML document with a schema for each type", async () => {
        const input = jsonInputForTargetLanguage("openapi");
        await input.addSource({
            name: "People",
            samples: ['[{"name": "Ada", "no": null}, {"name": "Bo", "no": 1}]'],
        });
        const inputData = new InputData();
        inputData.addInput(input);
        expect(await generate(inputData)).toBe(`openapi: 3.1.0
info:
  title: People
  version: 1.0.0
paths: {}
components:
  schemas:
    People:
      type: array
      items:
        $ref: "#/components/schemas/Person"
    Person:
      type: object
      properties:
        name:
          type: string
        "no":
          type:
            - integer
            - "null"
      required:
        - name
        - "no"
      additionalProperties: false
`);
    });

    test("every top level has its name, also if they have the same type", async () => {
        const input = jsonInputForTargetLanguage("openapi");
        await input.addSource({ name: "Cat", samples: ['{"age": 1}'] });
        await input.addSource({ name: "Dog", samples: ['{"age": 2}'] });
        const inputData = new InputData();
        inputData.addInput(input);
        const { components } = YAML.parse(await generate(inputData));
        expect(Object.keys(components.schemas).sort()).toEqual(["Cat", "Dog"]);
    });

    const described = {
        type: "object",
        properties: {
            owner: { $ref: "#/definitions/Owner", description: "Who pays" },
        },
        definitions: {
            Owner: { type: "object", properties: { id: { type: "string" } } },
        },
    };

    test("3.1 has descriptions next to references", async () => {
        const { Order } = await schemasFor(described);
        expect(Order.properties.owner).toEqual({
            $ref: "#/components/schemas/Owner",
            description: "Who pays",
        });
    });

    test("3.0 has nothing next to references, because it's ignored", async () => {
        const { Order } = await schemasFor(described, "3.0");
        expect(Order.properties.owner).toEqual({
            allOf: [{ $ref: "#/components/schemas/Owner" }],
            description: "Who pays",
        });
    });

    const payment = {
        type: "object",
        required: ["payment"],
        properties: {
            payment: {
                anyOf: [
                    { $ref: "#/definitions/Card" },
                    { $ref: "#/definitions/Cash" },
                    { type: "null" },
                ],
            },
        },
        definitions: {
            Card: {
                type: "object",
                required: ["kind"],
                properties: { kind: { const: "card" } },
            },
            Cash: {
                type: "object",
                required: ["kind"],
                properties: { kind: { const: "cash" } },
            },
        },
    };

    test.each([
        "3.0",
        "3.1",
    ] as const)("%s has discriminators, and unions with null", async (version) => {
        const schemas = await schemasFor(payment, version);
        const [name, union] =
            Object.entries<{
                oneOf?: Array<{ $ref: string }>;
                discriminator: { propertyName: string; mapping: object };
            }>(schemas).find(([, { oneOf }]) => oneOf !== undefined) ?? [];
        const $ref = `#/components/schemas/${name}`;
        expect(schemas.Order.properties.payment).toEqual(
            version === "3.0"
                ? { allOf: [{ $ref }], nullable: true }
                : { anyOf: [{ $ref }, { type: "null" }] },
        );
        expect(union?.discriminator.propertyName).toBe("kind");
        expect(Object.keys(union?.discriminator.mapping ?? {})).toEqual([
            "card",
            "cash",
        ]);
        expect(Object.values(union?.discriminator.mapping ?? {})).toEqual(
            union?.oneOf?.map((member) => member.$ref),
        );
    });

    test("escapes characters that YAML readers reject", async () => {
        const input = jsonInputForTargetLanguage("openapi");
        const key = "a\u007f\u0085\u2028\ufeffb";
        await input.addSource({
            name: "Odd",
            samples: [JSON.stringify({ [key]: 1 })],
        });
        const inputData = new InputData();
        inputData.addInput(input);
        const text = await generate(inputData);
        expect(text).toContain('"a\\u007f\\u0085\\u2028\\ufeffb":');
        const { Odd } = YAML.parse(text).components.schemas;
        expect(Object.keys(Odd.properties)).toEqual([key]);
    });

    test("the extension of the output file can choose JSON", async () => {
        const source = path.join(directory, "person.json");
        const out = path.join(directory, "api.json");
        fs.writeFileSync(source, '{"name": "Ada"}');
        await main({ src: [source], lang: "openapi", out });
        const { openapi } = JSON.parse(fs.readFileSync(out, "utf8"));
        expect(openapi).toBe("3.1.0");
    });
});
