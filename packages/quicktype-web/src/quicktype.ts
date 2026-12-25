import {
	type SerializedRenderResult,
	InputData,
	JSONSchemaInput,
	JSONSchemaStore,
	type JSONSchema,
	type Input,
	jsonInputForTargetLanguage,
	parseJSON,
	schemaForOpenAPI,
	schemaForTypeScript,
	type LanguageName,
} from "quicktype-core";

import type { Thread } from "./threads";

export enum SourceType {
	JSON = "JSON",
	Multiple = "Multiple JSON",
	Schema = "JSON Schema",
	OpenAPI = "OpenAPI",
	TypeScript = "TypeScript",
	Postman = "Postman v2.1",
}

export const sourceTypes = [
	SourceType.JSON,
	SourceType.Multiple,
	SourceType.Schema,
	SourceType.OpenAPI,
	SourceType.TypeScript,
	SourceType.Postman,
];

export interface RenderError {
	message: string;
	errorMessageKind?: string;
}

export type Files = { [filename: string]: SerializedRenderResult };

export interface AsyncSerializedRenderResult {
	result?: Files;
	error?: RenderError;
	threads?: Thread[];
	threadSources: Source[];
	receipt: number;
}

export interface Sample {
	name: string;
	source: string;
}

export interface Source {
	topLevelName: string;
	samples: Sample[];
	description?: string;
}

export class BrowserSchemaStore extends JSONSchemaStore {
	async fetch(address: string): Promise<JSONSchema | undefined> {
		const fetched = await fetch(address);
		if (!fetched.ok) {
			return undefined;
		}
		return parseJSON(await fetched.text(), "JSON Schema", address);
	}
}

export async function makeTypeSources(
	sourceType: SourceType,
	sources: Source[],
	targetLanguage: LanguageName,
	schemaStore = new BrowserSchemaStore(),
): Promise<InputData> {
	let input: Input<any>;
	switch (sourceType) {
		case SourceType.Schema:
			const schemaInput = new JSONSchemaInput(schemaStore);
			for (const s of sources) {
				await schemaInput.addSource({
					name: s.topLevelName,
					schema: s.samples[0].source,
				});
			}
			input = schemaInput;
			break;
		case SourceType.OpenAPI:
			const openAPIInput = new JSONSchemaInput(undefined);
			await openAPIInput.addSource(
				await schemaForOpenAPI(
					sources.flatMap((s) => s.samples.map(({ source }) => ({ source }))),
					schemaStore,
				),
			);
			input = openAPIInput;
			break;
		case SourceType.TypeScript:
			const typeScriptInput = new JSONSchemaInput(undefined);
			for (const s of sources) {
				await typeScriptInput.addSource(
					schemaForTypeScript(
						s.samples.map(({ source }) => ({ source })),
					),
				);
			}
			input = typeScriptInput;
			break;
		default:
			const jsonInput = jsonInputForTargetLanguage(targetLanguage);
			for (const s of sources) {
				await jsonInput.addSource({
					name: s.topLevelName,
					samples: s.samples.map((x) => x.source),
					description: s.description,
				});
			}
			input = jsonInput;
			break;
	}
	const inputData = new InputData();
	inputData.addInput(input);
	return inputData;
}
