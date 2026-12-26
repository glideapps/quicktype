import Ajv from "ajv";
import draft6 from "ajv/dist/refs/json-schema-draft-06.json";
import { buildSchema, introspectionFromSchema } from "graphql";
import { InputData, quicktype } from "quicktype-core";
import { GraphQLInput } from "quicktype-graphql-input";
import { expect, test } from "vitest";

test("custom GraphQL scalar mappings apply only to the configured input", async () => {
    const schema = buildSchema(`
        scalar JSON
        scalar BigInt
        type Query { config: JSON!, count: BigInt! }
    `);
    const source = {
        name: "Response",
        schema: { data: introspectionFromSchema(schema) },
        query: "{ config count }",
    };

    async function validator(input: GraphQLInput) {
        input.addSourceSync(source);
        const inputData = new InputData();
        inputData.addInput(input);
        const { lines } = await quicktype({ lang: "schema", inputData });
        return new Ajv()
            .addMetaSchema(draft6)
            .compile(JSON.parse(lines.join("\n")));
    }

    const response = { data: { config: { theme: "dark" }, count: 42 } };
    const mapped = await validator(
        new GraphQLInput(
            new Map([
                ["JSON", "any"],
                ["BigInt", "integer"],
            ]),
        ),
    );
    expect(mapped(response)).toBe(true);
    expect(mapped({ data: { config: {}, count: 1.5 } })).toBe(false);

    const original = await validator(new GraphQLInput());
    expect(original(response)).toBe(false);
    expect(original({ data: { config: "dark", count: "42" } })).toBe(true);
});
