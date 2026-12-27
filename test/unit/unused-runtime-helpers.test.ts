import { expect, test } from "vitest";

import {
    InputData,
    jsonInputForTargetLanguage,
    quicktype,
} from "quicktype-core";

test.each([
    "typescript",
    "javascript",
    "flow",
])("%s emits only the runtime helpers used by a simple object", async (lang) => {
    const input = jsonInputForTargetLanguage(lang);
    await input.addSource({
        name: "Person",
        samples: [JSON.stringify({ name: "Alex" })],
    });
    const inputData = new InputData();
    inputData.addInput(input);
    const { lines } = await quicktype({ lang, inputData });

    const source = lines.join("\n");
    expect(source).toContain("function r(");
    expect(source).toContain("function o(");
    expect(source).not.toMatch(/function [aimnpsu]\(/);
});
