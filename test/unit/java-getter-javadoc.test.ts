import { InputData, JSONSchemaInput, quicktype } from "quicktype-core";
import { expect, test } from "vitest";

async function render(justTypes: boolean): Promise<string> {
    const input = new JSONSchemaInput(undefined);
    await input.addSource({
        name: "Person",
        schema: JSON.stringify({
            type: "object",
            description: "A person.",
            properties: {
                name: {
                    type: "string",
                    description: "Full name.\nPreserves case.",
                },
                age: { type: "integer" },
                "": { type: "string", description: "Missing label." },
                alias: {
                    type: "string",
                    description: "{@return the preferred name}",
                },
                id: {
                    type: "string",
                    description: "Identifier.\n@return the original ID",
                },
            },
        }),
    });
    const inputData = new InputData();
    inputData.addInput(input);
    const result = await quicktype({
        inputData,
        lang: "java",
        rendererOptions: { "just-types": justTypes },
    });
    return result.lines.join("\n");
}

test.each([
    true,
    false,
])("documents getter return values (just-types: %s)", async (justTypes) => {
    const source = await render(justTypes);
    expect(source).toContain(
        " * Full name.\n     * Preserves case.\n     * @return the value of {@code name}",
    );
    expect(source).toContain(" * @return the original ID");
    expect(source).toContain(" * {@return the preferred name}");
    expect(source).toContain(
        " * @return a map containing the value for the empty key",
    );
    expect(source.match(/@return/g)).toHaveLength(4);
});
