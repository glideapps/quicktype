// The fixture for Effect 3 bundles the generated code with esbuild, which
// doesn't type check it, so it can't notice missing type annotations.
import { expect, test } from "vitest";

import {
    InputData,
    jsonInputForTargetLanguage,
    quicktype,
} from "quicktype-core";

test("annotates references to classes, because recursive ones can't be inferred", async () => {
    const language = "typescript-effect-schema";
    const jsonInput = jsonInputForTargetLanguage(language);
    await jsonInput.addSource({
        name: "Node",
        samples: [
            '{"value":1,"children":[{"value":2,"children":[{"value":3,"children":[]}]}]}',
        ],
    });
    const inputData = new InputData();
    inputData.addInput(jsonInput);
    const { lines } = await quicktype({
        inputData,
        lang: language,
        rendererOptions: { "effect-version": "3" },
    });

    expect(lines.join("\n")).toContain("S.suspend((): S.Schema<Node> => Node)");
});
