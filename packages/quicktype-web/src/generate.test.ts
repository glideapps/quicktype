import { describe, expect, it } from "vitest";

import { generateFiles } from "./generate";
import { SourceType } from "./quicktype";
import { lookupSample } from "./samples";

describe("generateFiles", () => {
	it(
		"generates TypeScript from a small JSON sample",
		async () => {
			const { result, error } = await generateFiles({
				receipt: 1,
				sourceType: SourceType.JSON,
				sources: [
					{
						topLevelName: "Person",
						samples: [
							{ name: "one", source: '{"name":"Ada","age":36}' },
						],
					},
				],
				options: { lang: "typescript" },
			});

			expect(error).toBeUndefined();
			expect(result).toBeDefined();
			const text = Object.values(result ?? {})
				.flatMap((file) => file.lines)
				.join("\n");
			expect(text).toMatch(/interface Person/);
			expect(text).toMatch(/name/);
		},
		15000,
	);

	it("generates Blood", async () => {
		const { result, error } = await generateFiles({
			receipt: 1,
			sourceType: SourceType.JSON,
			sources: [
				{
					topLevelName: "Person",
					samples: [{ name: "one", source: '{"name":"Ada","age":36}' }],
				},
			],
			options: { lang: "blood" },
		});

		expect(error).toBeUndefined();
		const text = Object.values(result ?? {})
			.flatMap((file) => file.lines)
			.join("\n");
		expect(text).toMatch(/pub struct Person \{/);
	}, 15000);

	it("generates TypeScript from forgiving JSON", async () => {
		const { result, error } = await generateFiles({
			receipt: 1,
			sourceType: SourceType.JSON,
			sources: [
				{
					topLevelName: "Person",
					samples: [
						{ name: "one", source: "{name: 'Ada', /* x */ }\n{age: 36}" },
					],
				},
			],
			options: { lang: "typescript" },
		});

		expect(error).toBeUndefined();
		const text = Object.values(result ?? {})
			.flatMap((file) => file.lines)
			.join("\n");
		expect(text).toMatch(/interface Person/);
		expect(text).toMatch(/name\?:\s+string/);
		expect(text).toMatch(/age\?:\s+number/);
	}, 15000);

	it("generates Go from TypeScript", async () => {
		const generate = (source: string) =>
			generateFiles({
				receipt: 1,
				sourceType: SourceType.TypeScript,
				sources: [
					{ topLevelName: "Person", samples: [{ name: "person.ts", source }] },
				],
				options: { lang: "go" },
			});

		const { result, error } = await generate(
			"interface Person { name: string; friends: Partial<Person>[] }",
		);
		expect(error).toBeUndefined();
		const text = Object.values(result ?? {})
			.flatMap((file) => file.lines)
			.join("\n");
		expect(text).toMatch(/type Person struct/);

		const failed = await generate("interface Person { name: Name }");
		expect(failed.error?.message).toMatch(/Cannot find name 'Name'/);
	}, 15000);

	it.each([
		"person.ts",
		"playlist.ts",
		"orders.ts",
	])("generates several languages from the sample %s", async (name) => {
		const sample = lookupSample(name);
		expect(sample?.sourceType).toBe(SourceType.TypeScript);
		for (const lang of ["blood", "csharp", "swift", "python", "typescript"] as const) {
			const { result, error } = await generateFiles({
				receipt: 1,
				sourceType: SourceType.TypeScript,
				sources: sample?.sources ?? [],
				options: { lang },
			});
			expect(error).toBeUndefined();
			expect(Object.keys(result ?? {})).not.toHaveLength(0);
		}
	}, 15000);
});
