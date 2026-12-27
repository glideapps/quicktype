import {
    InputData,
    JSONSchemaInput,
    quicktype,
} from "../../packages/quicktype-core/src/index.js";
import { describe, expect, test } from "vitest";

// A fixture can't cover this: most languages' JSON libraries, and Zod's and
// Effect's records, treat unlisted `__proto__` properties differently.
describe("JavaScript properties named __proto__ that the type doesn't list", () => {
    test("are kept as own properties", async () => {
        const schemaInput = new JSONSchemaInput(undefined);
        await schemaInput.addSource({
            name: "TopLevel",
            schema: JSON.stringify({
                type: "object",
                properties: { name: { type: "string" } },
            }),
        });
        const inputData = new InputData();
        inputData.addInput(schemaInput);
        const { lines } = await quicktype({ inputData, lang: "javascript" });
        const module = { exports: {} as Record<string, CallableFunction> };
        new Function("module", lines.join("\n"))(module);

        const json = '{"name":"x","__proto__":{"admin":true}}';
        const value = module.exports.toTopLevel(json);
        expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
        expect(value.admin).toBeUndefined();
        expect(JSON.parse(module.exports.topLevelToJson(value))).toEqual(
            JSON.parse(json),
        );
    });
});


describe("properties named __proto__ in Zod, Effect Schema and PropTypes", () => {
    async function generate(lang: string, schema: object): Promise<string> {
        const schemaInput = new JSONSchemaInput(undefined);
        await schemaInput.addSource({
            name: "TopLevel",
            schema: JSON.stringify(schema),
        });
        const inputData = new InputData();
        inputData.addInput(schemaInput);
        const { lines } = await quicktype({ inputData, lang });
        return lines.join("\n");
    }

    test.each([
        "typescript-zod",
        "typescript-effect-schema",
        "javascript-prop-types",
    ])("emits a computed key in %s", async (lang) => {
        const output = await generate(lang, {
            type: "object",
            properties: {
                a: {
                    type: "object",
                    properties: { __proto__: { type: "integer" } },
                    required: ["__proto__"],
                },
            },
            required: ["a"],
        });
        expect(output).toContain('["__proto__"]:');
        expect(output).not.toContain('"__proto__":');
    });

    test("preprocesses optional inherited properties in Zod", async () => {
        const output = await generate("typescript-zod", {
            type: "object",
            properties: {
                a: {
                    type: "object",
                    properties: { toString: { type: "string" } },
                },
            },
            required: ["a"],
        });
        expect(output).toContain("Object.create(null)");
    });
});
