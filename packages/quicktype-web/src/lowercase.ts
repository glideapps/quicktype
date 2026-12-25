/// Names that start with a capital and have no other, so the pattern below
/// can't tell them from the first word of a sentence.
const NAMES = new Set([
	"Alamofire",
	"Boost",
	"Claude",
	"Cursor",
	"Equatable",
	"Freezed",
	"Hashable",
	"Hive",
	"Jackson",
	"Java",
	"Klaxon",
	"Linux",
	"Lombok",
	"Objective",
	"Postman",
	"Pydantic",
	"Python",
	"Pythonic",
	"Swift",
]);

/// The interface is written in lowercase. This lowercases the first word of
/// each sentence and leaves names, abbreviations, and code alone: "Use a map"
/// becomes "use a map", but "JSON strings" and "List<T>" stay as they are.
export function lowercase(text: string): string {
	return text.replace(
		/(^|[.!?]\s+)([A-Z][a-z]+)(?=['’-]?[a-z]*[,.:]?(?:\s|$))/g,
		(match, before: string, word: string) =>
			NAMES.has(word) ? match : before + word.toLowerCase(),
	);
}
