import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
    FetchingJSONSchemaStore,
    InputData,
    JSONSchemaInput,
    type LanguageName,
    isOpenAPI,
    quicktype,
    schemaForOpenAPI,
} from "quicktype-core";
import { afterAll, describe, expect, test } from "vitest";

import { main, parseCLIOptions } from "../../src/index.js";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "openapi-input-"));

afterAll(() => {
    fs.rmSync(directory, { recursive: true, force: true });
});

function writeFile(name: string, content: string): string {
    const fileName = path.join(directory, name);
    fs.mkdirSync(path.dirname(fileName), { recursive: true });
    fs.writeFileSync(fileName, content);
    return fileName;
}

function withSchemas(schemas: unknown, version = "3.0.3"): string {
    return JSON.stringify({ openapi: version, components: { schemas } });
}

function withOperation(operation: unknown): string {
    return JSON.stringify({
        openapi: "3.1.0",
        paths: { "/pets/{id}": { get: operation } },
    });
}

function jsonContent(schema: unknown): unknown {
    return { content: { "application/json; charset=utf-8": { schema } } };
}

async function definitionsFor(source: string) {
    const { schema } = await schemaForOpenAPI([{ source }]);
    return JSON.parse(schema ?? "").definitions;
}

async function generate(source: string, lang: LanguageName): Promise<string> {
    const input = new JSONSchemaInput(undefined);
    await input.addSource(await schemaForOpenAPI([{ source }]));
    const inputData = new InputData();
    inputData.addInput(input);
    const rendererOptions = { "just-types": "true" };
    const result = await quicktype({ inputData, lang, rendererOptions });
    return result.lines.join("\n");
}

const inlineObject = { type: "object", properties: { a: { type: "string" } } };

describe("schemas in OpenAPI documents", () => {
    test("become types, in YAML and JSON", async () => {
        const output = await generate(
            `openapi: 3.0.3
components:
  schemas:
    Pet:
      title: An animal
      type: object
      required: [name, owner]
      properties:
        name: { type: string }
        owner: { $ref: '#/components/schemas/Owner' }
    Owner:
      type: object
      properties:
        email: { type: string }
`,
            "typescript",
        );
        expect(output).toMatch(/interface Pet \{[^}]*owner: +Owner;/);
        expect(output).toMatch(/interface Owner \{[^}]*email\?: +string;/);

        const json = withSchemas({ Pet: inlineObject });
        expect(await generate(json, "typescript")).toContain("interface Pet ");
    });

    test("can be from Swagger 2.0", async () => {
        const definitions = await definitionsFor(`
swagger: "2.0"
definitions:
  Page«Pet»: { type: array, items: { $ref: '#/definitions/Pet' } }
  Pet: { type: object, properties: { tag: { type: string, x-nullable: true } } }
paths:
  /pets:
    post:
      operationId: addPet
      parameters:
        - { in: query, name: dry, type: boolean }
        - in: body
          name: pet
          schema: { type: object, properties: { name: { type: string } } }
      responses:
        "200": { schema: { $ref: '#/definitions/Pet' } }
`);
        expect(Object.keys(definitions)).toEqual([
            "Page_Pet",
            "Pet",
            "addPet_request",
        ]);
        expect(definitions.Page_Pet.items.$ref).toBe("#/definitions/Pet");
        expect(definitions.Pet.properties.tag.type).toEqual(["string", "null"]);
    });

    test("can be nullable", async () => {
        const { T } = await definitionsFor(
            withSchemas({
                T: {
                    type: "object",
                    properties: {
                        simple: { type: "string", nullable: true },
                        cases: {
                            type: "string",
                            nullable: true,
                            enum: ["a"],
                        },
                        ref: {
                            $ref: "#/components/schemas/T",
                            nullable: true,
                        },
                        all: {
                            nullable: true,
                            description: "D",
                            allOf: [{ $ref: "#/components/schemas/T" }],
                        },
                        not: { type: "string", nullable: false },
                    },
                },
            }),
        );
        const ref = { $ref: "#/definitions/T" };
        expect(T.properties).toEqual({
            simple: { type: ["string", "null"] },
            cases: { type: ["string", "null"], enum: ["a", null] },
            ref: { anyOf: [ref, { type: "null" }] },
            all: {
                description: "D",
                anyOf: [{ allOf: [ref] }, { type: "null" }],
            },
            not: { type: "string" },
        });
    });

    test.each([
        ["3.0.3", { nullable: true, type: "object" }],
        ["3.1.0", { type: ["object", "null"] }],
    ])("keep their names if they are nullable in %s", async (version, type) => {
        const loan = { $ref: "#/components/schemas/Loan" };
        const source = withSchemas(
            {
                Book: {
                    type: "object",
                    required: ["loan"],
                    properties: { loan },
                },
                Extended: { allOf: [loan, inlineObject] },
                Loan: { ...type, properties: { due: { type: "string" } } },
            },
            version,
        );
        const output = await generate(source, "typescript");
        expect(output).toMatch(/loan: +null \| Loan;/);
        expect(output).toContain("interface Loan ");
        expect(output).toContain("interface Extended ");
    });

    test("can use what is next to a reference since 3.1", async () => {
        const schemas = {
            A: { $ref: "#/components/schemas/B", description: "D" },
            B: { type: "string" },
        };
        const old = await definitionsFor(withSchemas(schemas));
        expect(old.A).toEqual({ $ref: "#/definitions/B" });
        const current = await definitionsFor(withSchemas(schemas, "3.1.1"));
        expect(current.A).toEqual({
            $ref: "#/definitions/B",
            description: "D",
        });
    });

    test("can be referred to by any path", async () => {
        const { A, B_a_b } = await definitionsFor(
            withSchemas({
                A: { $ref: "#/components/schemas/B/properties/a~1b" },
                B: { type: "object", properties: { "a/b": inlineObject } },
            }),
        );
        expect(A.$ref).toBe("#/definitions/B_a_b");
        expect(B_a_b).toEqual(inlineObject);
    });

    test("ignore examples that look like schemas", async () => {
        const { T } = await definitionsFor(
            withSchemas({
                T: { type: "object", example: { $ref: "#/nope", $id: "x" } },
            }),
        );
        expect(T).toEqual({ type: "object" });
    });

    test("keep strings that look like numbers in YAML", async () => {
        const { V } = await definitionsFor(`
openapi: 3.0.3
components: { schemas: { V: { type: string, enum: [1.5, 2, x] } } }
`);
        expect(V.enum).toEqual(["1.5", "2", "x"]);
    });
});

describe("requests and responses without named schemas", () => {
    test("get names from the operation", async () => {
        const definitions = await definitionsFor(
            withOperation({
                operationId: "getPet",
                requestBody: jsonContent(inlineObject),
                responses: {
                    200: jsonContent({ type: "array", items: inlineObject }),
                    404: jsonContent(inlineObject),
                    500: { description: "No content" },
                },
            }),
        );
        expect(Object.keys(definitions)).toEqual([
            "getPet_request",
            "getPet_response",
            "getPet_404_response",
        ]);
    });

    test("get names from the path without an operation ID", async () => {
        const source = withOperation({
            responses: { 200: jsonContent(inlineObject) },
        });
        const output = await generate(source, "typescript");
        expect(output).toContain("interface GetPetsIDResponse ");
    });

    test("are left out if they have nothing new", async () => {
        const document = JSON.parse(withSchemas({ Pet: inlineObject }));
        const ref = { $ref: "#/components/schemas/Pet" };
        const operation = JSON.parse(
            withOperation({
                responses: {
                    200: jsonContent({ type: "array", items: ref }),
                    201: jsonContent({ type: "string" }),
                    202: jsonContent({ allOf: [ref] }),
                },
            }),
        );
        const source = JSON.stringify({ ...operation, ...document });
        expect(Object.keys(await definitionsFor(source))).toEqual(["Pet"]);
    });
});

describe("discriminators", () => {
    const union = {
        oneOf: [
            { $ref: "#/components/schemas/Cat" },
            { $ref: "#/components/schemas/Dog" },
        ],
        discriminator: {
            propertyName: "kind",
            mapping: { kitty: "#/components/schemas/Cat" },
        },
    };
    const base = {
        type: "object",
        required: ["kind"],
        properties: { kind: { type: "string" } },
    };
    const extended = (properties: unknown) => ({
        allOf: [
            { $ref: "#/components/schemas/Animal" },
            { type: "object", properties },
        ],
    });

    test("keep the members of unions apart", async () => {
        const output = await generate(
            withSchemas({
                Animal: base,
                Cat: extended({ lives: { type: "integer" } }),
                Dog: extended({ tricks: { type: "integer" } }),
                Pet: union,
            }),
            "typescript",
        );
        expect(output).toContain("type Pet = Cat | Dog;");
        expect(output).toMatch(/interface Cat \{[^}]*kind: +"kitty";/);
        expect(output).toMatch(/interface Dog \{[^}]*kind: +"Dog";/);
        expect(output).toMatch(/interface Animal \{[^}]*kind: +string;/);
    });

    test("don't change values that the members specify", async () => {
        const own = (value: string) => ({
            ...base,
            properties: { kind: { type: "string", enum: [value] } },
        });
        const { Cat, Dog } = await definitionsFor(
            withSchemas({ Cat: own("kitty"), Dog: own("puppy"), Pet: union }),
        );
        expect(Cat.properties.kind.enum).toEqual(["kitty"]);
        expect(Dog.properties.kind.enum).toEqual(["puppy"]);
    });
});

describe("OpenAPI documents in several files", () => {
    test("are read relative to each other", async () => {
        const address = writeFile(
            "multiple/openapi.yaml",
            `openapi: 3.0.3
paths:
  /pets: { $ref: paths/pets.yaml }
components:
  schemas:
    Error: { type: object, properties: { code: { type: integer } } }
`,
        );
        writeFile(
            "multiple/paths/pets.yaml",
            `get:
  operationId: listPets
  responses:
    "200":
      content:
        application/json:
          schema:
            type: object
            properties:
              pets: { type: array, items: { $ref: ../schemas/Pet.yaml } }
              error: { $ref: '../openapi.yaml#/components/schemas/Error' }
`,
        );
        writeFile(
            "multiple/schemas/Pet.yaml",
            "type: object\nproperties: { tag: { type: string, nullable: true } }",
        );

        const { schema } = await schemaForOpenAPI(
            [{ source: fs.readFileSync(address, "utf8"), address }],
            new FetchingJSONSchemaStore(),
        );
        const { definitions } = JSON.parse(schema ?? "");
        expect(Object.keys(definitions)).toEqual([
            "Error",
            "listPets_response",
            "Pet",
        ]);
        expect(definitions.listPets_response.properties.error.$ref).toBe(
            "#/definitions/Error",
        );
        expect(definitions.Pet.properties.tag.type).toEqual(["string", "null"]);
    });
});

describe("OpenAPI errors", () => {
    test.each([
        ['{"a": 1}', /not an OpenAPI document/],
        ['{"swagger": "1.2"}', /Version 1.2 is not supported/],
        ['{"openapi": "3.0.0", "paths": {}}', /no schemas/],
        [
            withSchemas({ A: { $ref: "#/components/schemas/Nope" } }),
            /Cannot find "#\/components\/schemas\/Nope"/,
        ],
        [
            withSchemas({ A: { $ref: "./pet.yaml" } }),
            /Cannot read ".\/pet.yaml"/,
        ],
    ])("%s", async (source, message) => {
        await expect(schemaForOpenAPI([{ source }])).rejects.toThrow(message);
    });
});

test("isOpenAPI recognizes OpenAPI documents", () => {
    expect(isOpenAPI("# Pets\nopenapi: 3.1.0\n")).toBe(true);
    expect(isOpenAPI("swagger: '2.0'")).toBe(true);
    expect(isOpenAPI('{"info": {}, "openapi": "3.0.3"}')).toBe(true);
    expect(isOpenAPI('{"spec": {"openapi": "3.0.3"}}')).toBe(false);
    expect(isOpenAPI('{"openapi": "yes"}')).toBe(false);
    expect(isOpenAPI("spec:\n  openapi: 3.0.3")).toBe(false);
});

describe("the CLI", () => {
    test.each([
        ["openapi.yaml", "openapi"],
        ["specs/petstore.openapi.json", "openapi"],
        ["https://example.com/v2/swagger.json?x=1", "openapi"],
        ["openapi-3.0.yml", "openapi"],
        ["pets.json", "json"],
        ["openapi/pets.json", "json"],
        ["myopenapi.json", "json"],
    ])("reads %s as %s", (file, srcLang) => {
        expect(parseCLIOptions([file, "--lang", "go"]).srcLang).toBe(srcLang);
    });

    test("lets --src-lang override the file name", () => {
        const options = ["openapi.json", "--src-lang", "json", "--lang", "go"];
        expect(parseCLIOptions(options).srcLang).toBe("json");
    });

    test("generates code from a file", async () => {
        const file = writeFile("api.json", withSchemas({ Pet: inlineObject }));
        const out = path.join(directory, "Pet.go");
        await main(["--src-lang", "openapi", file, "--out", out]);
        expect(fs.readFileSync(out, "utf8")).toContain("type Pet struct");
    });
});
