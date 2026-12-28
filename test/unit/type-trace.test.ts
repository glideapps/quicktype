import * as fs from "node:fs";
import * as path from "node:path";

import {
    InputData,
    JSONSchemaInput,
    type LanguageName,
    type SerializedRenderResult,
    defaultTargetLanguages,
    jsonInputForTargetLanguage,
    locateJSONSamples,
    quicktype,
} from "quicktype-core";
import { describe, expect, test } from "vitest";

const inputs = path.join(import.meta.dirname, "..", "inputs");
const languages = defaultTargetLanguages.map(({ name }) => name);

const band = JSON.stringify({
    band: "The Night Herons",
    members: [
        { name: "Ines", plays: "guitar" },
        { name: "Bo", plays: "drums", nickname: "Thunder" },
    ],
    next_show: { venue: "Pier 9", sold_out: false },
});

async function run(
    lang: LanguageName,
    file: string,
    source: string,
    traceTypes: boolean,
): Promise<SerializedRenderResult> {
    const inputData = new InputData();
    if (file.endsWith(".schema")) {
        const input = new JSONSchemaInput(undefined);
        await input.addSource({ name: "TopLevel", schema: source });
        inputData.addInput(input);
    } else {
        const input = jsonInputForTargetLanguage(lang);
        await input.addSource({ name: "TopLevel", samples: [source] });
        inputData.addInput(input);
    }

    return await quicktype({ inputData, lang, traceTypes });
}

describe.each(languages)("tracing types in %s", (lang) => {
    test("finds the code for each type", async () => {
        const { lines, trace } = await run(lang, "band.json", band, true);
        const types = trace?.types ?? [];
        expect(types).toHaveLength(3);
        for (const type of types) {
            expect(lines[type.nameLine]).toContain(type.name);
            expect(type.nameLine).toBeGreaterThanOrEqual(
                type.declaration.first,
            );
            expect(type.declaration.last).toBeLessThanOrEqual(type.lines.last);
        }

        for (let i = 1; i < types.length; i++) {
            expect(types[i].lines.first).toBeGreaterThan(
                types[i - 1].lines.last,
            );
        }

        const nickname = types.find((t) => t.members.has("nickname"));
        expect(lines[nickname?.members.get("nickname") ?? -1]).toMatch(
            /nickname/i,
        );
    });

    test.each([
        "json/priority/combinations1.json",
        "json/priority/keywords.json",
        "json/samples/kitchen-sink.json",
        "schema/enum.schema",
        "schema/union.schema",
    ])("does not change the output for %s", async (file) => {
        const source = fs.readFileSync(path.join(inputs, file), "utf8");
        const plain = await run(lang, file, source, false);
        const traced = await run(lang, file, source, true);
        expect(traced.lines).toEqual(plain.lines);
        expect(traced.annotations).toEqual(plain.annotations);
        expect(plain.trace).toBeUndefined();
    });
});

test("locates the values in forgiving JSON", () => {
    const text = "// Two\n{ a: [1, 'b'], }\n{ __proto__: null }";
    const [first, second] = locateJSONSamples(text);
    expect(text.slice(first.start, first.end)).toBe("{ a: [1, 'b'], }");
    const { a } = first.value as Record<string, typeof first>;
    const [, b] = a.value as Array<typeof first>;
    expect(b.value).toBe("b");
    expect(text.slice(b.start, b.end)).toBe("'b'");
    expect(Object.keys(second.value as object)).toEqual(["__proto__"]);
});
