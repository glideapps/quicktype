import {
    InputData,
    jsonInputForTargetLanguage,
    quicktypeMultiFile,
} from "quicktype-core";
import { expect, test, vi } from "vitest";

test("reusing a Go output file does not warn", async () => {
    const jsonInput = jsonInputForTargetLanguage("go");
    await jsonInput.addSource({
        name: "Top",
        samples: ['{"address":{"city":"x"}}'],
    });
    const inputData = new InputData();
    inputData.addInput(jsonInput);

    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
        const files = await quicktypeMultiFile({
            inputData,
            lang: "go",
            outputFilename: "top.go",
            rendererOptions: { "multi-file-output": true },
        });
        const topLevel = files.get("Top.go")?.lines.join("\n");
        expect(topLevel).toContain("func UnmarshalTop(");
        expect(topLevel).toContain("type Top struct");
        expect(log).not.toHaveBeenCalledWith(
            expect.stringContaining("Tried to emit file Top.go more than once"),
        );
    } finally {
        log.mockRestore();
    }
});
