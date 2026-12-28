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
