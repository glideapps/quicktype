import { describe, expect, it } from "vitest";
import {
	defaultInferenceFlags,
	defaultTargetLanguages,
	languageNamed,
	type LanguageName,
} from "quicktype-core";

import { generateFiles } from "./generate";
import { findUnusedOptions, neverUsedOptions } from "./optionEffects";
import { SourceType } from "./quicktype";
import type { GenerateRequest } from "./types";

function requestFor(
	lang: LanguageName,
	source: string,
	options: Record<string, unknown> = {},
	sourceType = SourceType.JSON,
): GenerateRequest {
	const rendererOptions = Object.fromEntries(
		(languageNamed(lang)?.optionDefinitions ?? []).map((def) => [
			def.name,
			def.defaultValue,
		]),
	);
	return {
		receipt: 1,
		sourceType,
		sources: [{ topLevelName: "Thing", samples: [{ name: "a", source }] }],
		options: { lang, ...defaultInferenceFlags, rendererOptions, ...options },
	};
}

async function unusedFor(request: GenerateRequest, maxTrialMs = 60_000) {
	const { result } = await generateFiles(request);
	return await findUnusedOptions(
		request,
		result ?? {},
		async () => true,
		maxTrialMs,
	);
}

const uuid = '{"id":"123e4567-e89b-12d3-a456-426655440000"}';

describe("findUnusedOptions", () => {
	it("uses UUID detection only for JSON with UUIDs", async () => {
		expect(await unusedFor(requestFor("typescript", uuid))).not.toContain(
			"inferUuids",
		);
		expect(
			await unusedFor(requestFor("typescript", '{"id":"abc"}')),
		).toContain("inferUuids");
	});

	it("uses an option that is off if turning it on would matter", async () => {
		expect(
			await unusedFor(requestFor("csharp", uuid, { inferUuids: false })),
		).not.toContain("inferUuids");
	});

	it("doesn't use UUID detection for languages without UUIDs", async () => {
		expect(await unusedFor(requestFor("rust", uuid))).toContain("inferUuids");
	});

	it("tries the language's own options", async () => {
		const unused = await unusedFor(
			requestFor("typescript", '{"thumb_url":"abc"}'),
		);
		const secondary = languageNamed("typescript").optionDefinitions.filter(
			({ kind }) => kind === "secondary",
		);
		expect(secondary.some(({ name }) => unused?.has(name))).toBe(true);
		expect(secondary.some(({ name }) => !unused?.has(name))).toBe(true);
	});

	it("leaves out inference for schemas", async () => {
		const unused = await unusedFor(
			requestFor("rust", '{"type":"object"}', {}, SourceType.Schema),
		);
		expect(unused).not.toContain("inferUuids");
	});

	it("stops when the answer isn't needed anymore", async () => {
		expect(
			await findUnusedOptions(
				requestFor("swift", uuid),
				{},
				async () => false,
			),
		).toBeUndefined();
	});

	it("falls back to what the language never uses for slow input", async () => {
		const request = requestFor("rust", uuid);
		expect(await unusedFor(request, 0)).toEqual(neverUsedOptions(request));
	});

	it("is right about what languages never use", async () => {
		const source =
			'{"id":"123e4567-e89b-12d3-a456-426655440000","at":"2020-01-01T00:00:00Z","day":"2020-01-01","n":"12","b":"true"}';
		for (const { name } of defaultTargetLanguages) {
			const request = requestFor(name as LanguageName, source);
			const { result } = await generateFiles(request);
			for (const flag of neverUsedOptions(request)) {
				const changed = await generateFiles({
					...request,
					options: { ...request.options, [flag]: false },
				});
				expect(changed.result, `${name} ${flag}`).toEqual(result);
			}
		}
	}, 30_000);
});
