import {
    InputData,
    JSONSchemaInput,
    quicktype,
} from "../../packages/quicktype-core/src/index.js";
import { expect, test } from "vitest";

// Fixtures only check that invalid data is rejected, not with which error.
test("JavaScript errors name the null type", async () => {
    const schemaInput = new JSONSchemaInput(undefined);
    await schemaInput.addSource({
        name: "TopLevel",
        schema: JSON.stringify({
            type: "object",
            properties: { name: { type: ["string", "null"] } },
            required: ["name"],
        }),
    });
    const inputData = new InputData();
    inputData.addInput(schemaInput);
    const { lines } = await quicktype({ inputData, lang: "javascript" });
    const module = { exports: {} as Record<string, CallableFunction> };
    new Function("module", lines.join("\n"))(module);

    expect(() => module.exports.toTopLevel('{"name":1}')).toThrow(
        /Expected one of \[.*null.*\]/,
    );
});
