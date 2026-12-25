import { isOpenAPI } from "quicktype-core";

import { SourceType } from "./quicktype";

/**
 * The source type after an edit. OpenAPI documents are easy to recognize, so
 * people can paste them without choosing the type first.
 */
export function sourceTypeForEdit(
	current: SourceType,
	source: string,
	isReplacing: boolean,
): SourceType {
	switch (current) {
		case SourceType.JSON:
		case SourceType.Schema:
		case SourceType.TypeScript:
			return isOpenAPI(source) ? SourceType.OpenAPI : current;
		case SourceType.OpenAPI:
			// Don't change it while someone is typing.
			return isReplacing && /^\s*[[{/]/.test(source) && !isOpenAPI(source)
				? SourceType.JSON
				: current;
		default:
			return current;
	}
}
