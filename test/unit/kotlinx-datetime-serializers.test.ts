// Kotlin's language-wide stringTypeMapping maps JSON Schema "date",
// "time", and "date-time" formats to java.time types for all frameworks.
// kotlinx.serialization has no built-in serializers for java.time, so the
// kotlinx renderer must emit custom KSerializer objects and register them
// with a `@file:UseSerializers(...)` annotation — otherwise the generated
// code doesn't compile ("Serializer has not been found for type
// 'OffsetDateTime'").

import { InputData, JSONSchemaInput, quicktype } from "quicktype-core";
import { describe, expect, test } from "vitest";

async function kotlinxOutput(
    properties: Record<string, unknown>,
): Promise<string> {
    return renderSchema({
        type: "object",
        properties,
        required: Object.keys(properties),
    });
}

async function renderSchema(root: Record<string, unknown>): Promise<string> {
    const schema = JSON.stringify({
        $schema: "http://json-schema.org/draft-06/schema#",
        ...root,
    });
    const schemaInput = new JSONSchemaInput(undefined);
    await schemaInput.addSource({ name: "TopLevel", schema });
    const inputData = new InputData();
    inputData.addInput(schemaInput);

    const result = await quicktype({
        inputData,
        lang: "kotlin",
        rendererOptions: { framework: "kotlinx" },
    });
    return result.lines.join("\n");
}

describe("kotlinx date/time serializers", () => {
    test("emits KSerializers and @file:UseSerializers for date/time types", async () => {
        const output = await kotlinxOutput({
            date: { type: "string", format: "date" },
            time: { type: "string", format: "time" },
            dateTime: { type: "string", format: "date-time" },
        });

        expect(output).toContain(
            "@file:UseSerializers(OffsetDateTimeSerializer::class, LocalDateSerializer::class, OffsetTimeSerializer::class)",
        );
        for (const [serializer, javaType] of [
            ["OffsetDateTimeSerializer", "OffsetDateTime"],
            ["LocalDateSerializer", "LocalDate"],
            ["OffsetTimeSerializer", "OffsetTime"],
        ]) {
            expect(output).toContain(
                `object ${serializer} : KSerializer<${javaType}>`,
            );
            expect(output).toContain(`import java.time.${javaType}`);
        }

        // The file annotation must precede the package declaration.
        expect(output.indexOf("@file:UseSerializers")).toBeLessThan(
            output.indexOf("package "),
        );
    });

    test("emits only the serializers that are used", async () => {
        const output = await kotlinxOutput({
            date: { type: "string", format: "date" },
        });

        expect(output).toContain(
            "@file:UseSerializers(LocalDateSerializer::class)",
        );
        expect(output).toContain("object LocalDateSerializer");
        expect(output).not.toContain("OffsetDateTimeSerializer");
        expect(output).not.toContain("OffsetTimeSerializer");
    });

    test("keeps top-level date serializers in the generated file", async () => {
        const output = await renderSchema({
            type: "array",
            items: { type: "string", format: "date-time" },
        });

        expect(output).toContain(
            "@Serializable\n@JvmInline\nvalue class TopLevel(val value: List<OffsetDateTime>) : List<OffsetDateTime> by value",
        );
    });

    test("follows nested collections and nullable dates", async () => {
        const output = await renderSchema({
            type: "object",
            additionalProperties: {
                type: "array",
                items: { type: ["string", "null"], format: "date" },
            },
        });

        expect(output).toContain(
            "value class TopLevel(val value: Map<String, List<LocalDate?>>)",
        );
    });

    test("keeps aliases for lists of classes with date properties", async () => {
        const output = await renderSchema({
            type: "array",
            items: {
                type: "object",
                properties: { date: { type: "string", format: "date" } },
            },
        });

        expect(output).toContain("typealias TopLevel = List<");
    });

    test("emits no serializer machinery without date/time types", async () => {
        const output = await kotlinxOutput({
            name: { type: "string" },
        });

        expect(output).not.toContain("@file:UseSerializers");
        expect(output).not.toContain("KSerializer");
        expect(output).not.toContain("java.time");
    });
});
