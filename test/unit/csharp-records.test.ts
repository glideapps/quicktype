import { describe, expect, test } from "vitest";

import {
    InputData,
    type RendererOptions,
    jsonInputForTargetLanguage,
    quicktype,
} from "quicktype-core";

async function renderCSharp(
    rendererOptions: RendererOptions,
    sample = '{"name":"Alice","age":37}',
): Promise<string> {
    const jsonInput = jsonInputForTargetLanguage("csharp");
    await jsonInput.addSource({
        name: "Person",
        samples: [sample],
    });
    const inputData = new InputData();
    inputData.addInput(jsonInput);
    const result = await quicktype({
        inputData,
        lang: "csharp",
        rendererOptions,
    });
    return result.lines.join("\n");
}

describe("C# use-records", () => {
    test.each([
        "NewtonSoft",
        "SystemTextJson",
    ] as const)("%s emits partial record when use-records is on", async (framework) => {
        const output = await renderCSharp({
            framework,
            "use-records": true,
        });
        expect(output).toContain("public partial record Person");
        expect(output).not.toMatch(/public partial class Person\b/);
        // Helpers stay classes; only data types become records.
        expect(output).toContain("public static partial class Serialize");
        expect(output).toContain("internal static partial class Converter");
    });

    test("is on by default", async () => {
        const output = await renderCSharp({});
        expect(output).toContain("public partial record Person");
    });

    test.each([
        { "use-records": false },
        // Records need C# 9.
        { "csharp-version": "8" },
        // Records can't inherit from a class.
        { "base-class": "EntityData" },
    ] as const)("emits partial class with %o", async (options) => {
        const output = await renderCSharp(options);
        expect(output).toContain("public partial class Person");
        expect(output).not.toContain("partial record");
    });

    test("avoids compiler-generated record member names", async () => {
        const output = await renderCSharp(
            { "use-records": true },
            '{"clone":"copy","equalityContract":"contract","printMembers":"members"}',
        );
        expect(output).not.toMatch(
            /public string (Clone|EqualityContract|PrintMembers) \{/,
        );
    });

    test("just-types with use-records still emits records", async () => {
        const output = await renderCSharp({
            "use-records": true,
            "just-types": true,
        });
        expect(output).toContain("public partial record Person");
        expect(output).not.toContain("JsonConverter");
        expect(output).not.toContain("FromJson");
    });
});

describe("C# csharp-version", () => {
    const sample = '{"id":1,"mixed":[1,"a",{"b":true}]}';

    test.each([
        "NewtonSoft",
        "SystemTextJson",
    ] as const)("%s uses the syntax of C# 15", async (framework) => {
        const output = await renderCSharp(
            { framework, "csharp-version": "15", "use-records": true },
            sample,
        );
        expect(output).toContain("namespace QuickType;");
        expect(output).toContain("public required long Id { get; init; }");
        expect(output).toContain(
            "public partial union MixedElement(long, MixedClass, string);",
        );
    });

    test("doesn't use newer syntax than the version has", async () => {
        const options = { "use-records": true } as const;
        const nine = await renderCSharp(
            { ...options, "csharp-version": "9" },
            sample,
        );
        expect(nine).toContain("public long Id { get; init; }");
        expect(nine).not.toContain("namespace QuickType;");

        const fourteen = await renderCSharp(
            { ...options, "csharp-version": "14" },
            sample,
        );
        expect(fourteen).toContain("public required long Id { get; init; }");
        expect(fourteen).toContain("public partial struct MixedElement");
    });
});
