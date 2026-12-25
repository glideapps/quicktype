import { describe, expect, it } from "vitest";

import { generateFiles } from "./generate";
import { SourceType } from "./quicktype";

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
});
