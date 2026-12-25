import {
	combineRenderResults,
	quicktypeMultiFile,
	type QuickTypeError,
} from "quicktype-core";

import {
	type BrowserSchemaStore,
	type Files,
	type RenderError,
	makeTypeSources,
} from "./quicktype";
import { type Thread, traceThreads } from "./threads";
import type { GenerateRequest } from "./types";

function makeRenderError(error: unknown): RenderError {
	const err = error as { message?: string; messageName?: string };
	let errorMessageKind: string | undefined;
	if (typeof err.messageName === "string") {
		const qtError = error as QuickTypeError;
		if (qtError.messageName !== "InternalError") {
			errorMessageKind = err.messageName;
		}
	}

	return {
		message: typeof err.message === "string" ? err.message : String(error),
		errorMessageKind,
	};
}

export async function generateFiles(
	{ options, sourceType, sources }: GenerateRequest,
	schemaStore?: BrowserSchemaStore,
): Promise<{
	result?: Files;
	error?: RenderError;
	threads?: Thread[];
}> {
	try {
		if (typeof options.lang !== "string") {
			throw new Error("Target language must be a string");
		}

		const filemap = await quicktypeMultiFile({
			...options,
			inputData: await makeTypeSources(
				sourceType,
				sources,
				options.lang,
				schemaStore,
			),
		});

		const result: Files = {};
		for (const [filename, output] of filemap) {
			result[filename] = {
				lines: Array.from(output.lines, (line) => String(line)),
				annotations: [],
			};
		}

		const { trace } = combineRenderResults(filemap);
		let threads: Thread[] | undefined;
		if (trace !== undefined) {
			try {
				threads = traceThreads(sources, trace);
			} catch (error) {
				// The code is worth more than its explanation
				console.error("Cannot trace the types", error);
			}
		}
		return { result, threads };
	} catch (error) {
		return { error: makeRenderError(error) };
	}
}
