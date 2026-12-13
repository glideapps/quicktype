import { InputData, JSONSchemaInput, quicktype } from "quicktype-core";
import { expect, test } from "vitest";

async function renderGo(properties: object): Promise<string> {
    const schemaInput = new JSONSchemaInput(undefined);
    await schemaInput.addSource({
        name: "TopLevel",
        schema: JSON.stringify({
            type: "object",
            properties,
            required: Object.keys(properties),
        }),
    });

    const inputData = new InputData();
    inputData.addInput(schemaInput);

    const result = await quicktype({ inputData, lang: "go" });
    return result.lines.join("\n");
}

test("Go keeps a property named - from being omitted by encoding/json", async () => {
    const output = await renderGo({ "-": { type: "integer" } });

    // `json:"-"` makes encoding/json skip the field; `json:"-,"` names it "-".
    expect(output).toContain('`json:"-,"`');
    expect(output).not.toContain('`json:"-"`');
});
