import {
    InputData,
    jsonInputForTargetLanguage,
    quicktype,
} from "quicktype-core";
import { describe, expect, test } from "vitest";

// The fixtures always use the same, longer, top-level name. Only top-level types
// that aren't classes, such as arrays, get these functions in the header.
describe("Objective-C top-level names", () => {
    test.each([
        ["Pet", "QTPet"],
        ["Users", "QTUsers"],
        ["Person", "QTPerson"],
    ])("declares the functions for %s", async (name, typeName) => {
        const input = jsonInputForTargetLanguage("objective-c");
        await input.addSource({ name, samples: ['[{ "id": 1 }]'] });
        const inputData = new InputData();
        inputData.addInput(input);

        const { lines } = await quicktype({ inputData, lang: "objective-c" });
        const output = lines.join("\n");
        expect(output).toMatch(
            new RegExp(`^NSData +\\*_Nullable ${typeName}ToData\\(.*;$`, "m"),
        );
        expect(output).toMatch(
            new RegExp(`^NSString +\\*_Nullable ${typeName}ToJSON\\(.*;$`, "m"),
        );
    });
});
