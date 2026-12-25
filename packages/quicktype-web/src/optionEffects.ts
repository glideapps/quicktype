import { createContext } from "react";
import {
	inferenceFlagNames,
	inferenceFlags,
	languageNamed,
	type OptionDefinition,
	type TargetLanguage,
} from "quicktype-core";

import { generateFiles } from "./generate";
import { BrowserSchemaStore, type Files, SourceType } from "./quicktype";
import type { GenerateRequest } from "./types";

/// The names of the options on the Other tab that wouldn't change the current
/// output. Empty until we know.
export const UnusedOptionsContext = createContext<ReadonlySet<string>>(
	new Set(),
);

/// Trying an option generates the code again, on the main thread. When that is
/// slower than this, trying them all would make typing stutter.
const MAX_TRIAL_MS = 200;

/// Schemas and types say what they mean, so there is nothing to infer.
export function infersTypes(sourceType: SourceType): boolean {
	return ![
		SourceType.Schema,
		SourceType.OpenAPI,
		SourceType.TypeScript,
	].includes(sourceType);
}

function languageOf({ options }: GenerateRequest): TargetLanguage | undefined {
	return typeof options.lang === "string"
		? languageNamed(options.lang)
		: undefined;
}

/// The options that the language doesn't use for any input, because it has no
/// type for that kind of string, such as UUIDs.
export function neverUsedOptions(request: GenerateRequest): Set<string> {
	const mapping = languageOf(request)?.stringTypeMapping;
	if (mapping === undefined || !infersTypes(request.sourceType)) {
		return new Set();
	}
	return new Set(
		inferenceFlagNames.filter((name) => {
			const { stringType } = inferenceFlags[name];
			return (
				stringType !== undefined &&
				(mapping.get(stringType) ?? "string") === "string"
			);
		}),
	);
}

function otherValues(def: OptionDefinition, current: unknown): unknown[] {
	switch (def.optionType) {
		case "boolean":
			return [!current];
		case "enum": {
			const values = Object.keys(def.values ?? {});
			const selected = String(current ?? values[0]);
			return values.filter((value) => value !== selected);
		}
		default:
			// We can't guess what to type
			return [];
	}
}

type Options = GenerateRequest["options"];

/// The changes to try for each option. An option is used if any of them
/// changes the output.
function makeTrials(
	language: TargetLanguage,
	request: GenerateRequest,
): Map<string, Options[]> {
	const { sourceType } = request;
	// Tracing takes time, and doesn't change the code
	const options: Options = { ...request.options, traceTypes: false };
	const trials = new Map<string, Options[]>();
	if (infersTypes(sourceType)) {
		for (const name of inferenceFlagNames) {
			trials.set(name, [{ ...options, [name]: !options[name] }]);
		}
	}
	for (const name of neverUsedOptions(request)) {
		trials.set(name, []);
	}

	const rendererOptions: Record<string, unknown> =
		options.rendererOptions ?? {};
	for (const def of language.optionDefinitions) {
		if (def.kind !== "secondary" || def.optionType === "string") continue;
		trials.set(
			def.name,
			otherValues(def, rendererOptions[def.name]).map(
				(value) =>
					({
						...options,
						rendererOptions: { ...rendererOptions, [def.name]: value },
					}) as Options,
			),
		);
	}
	return trials;
}

function textOf(files: Files): string {
	return JSON.stringify(
		Object.entries(files).map(([name, { lines }]) => [name, lines]),
	);
}

/// Finds the options that wouldn't change `output`, by trying them. That gives
/// the right answer for every language, input, and combination of options
/// without having to know what each option does.
///
/// Calls `pause` before each try, and stops when that returns false, because
/// the answer isn't needed anymore. If the code takes long to generate, only
/// finds the options that the language never uses.
export async function findUnusedOptions(
	request: GenerateRequest,
	output: Files,
	pause: () => Promise<boolean>,
	maxTrialMs = MAX_TRIAL_MS,
): Promise<ReadonlySet<string> | undefined> {
	const language = languageOf(request);
	if (language === undefined) return new Set();

	const current = textOf(output);
	const schemaStore = new BrowserSchemaStore();
	const unused = new Set<string>();
	for (const [name, trials] of makeTrials(language, request)) {
		let used = false;
		for (const options of trials) {
			if (!(await pause())) return undefined;
			const start = performance.now();
			const { result } = await generateFiles(
				{ ...request, options },
				schemaStore,
			);
			if (performance.now() - start > maxTrialMs) {
				return neverUsedOptions(request);
			}
			// An option that breaks the output certainly matters
			used = result === undefined || textOf(result) !== current;
			if (used) break;
		}
		if (!used) unused.add(name);
	}
	return unused;
}
