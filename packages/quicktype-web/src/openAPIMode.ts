import type { Ace } from "ace-builds";

import ace from "./ace-global";

import "ace-builds/src-noconflict/mode-json5";
import "ace-builds/src-noconflict/mode-yaml";

import { HighlightState, openAPITokenizer } from "./openAPIHighlighter";

/** Ace's mode for typing in the language, with our colors */
function openAPIMode(base: "json5" | "yaml"): Ace.SyntaxMode {
	const { Mode } = ace.require(`ace/mode/${base}`);
	const mode = new Mode();
	mode.$tokenizer = openAPITokenizer;

	// The modes only indent after a brace in the state that they call "start".
	const { getNextLineIndent } = mode;
	mode.getNextLineIndent = (state: unknown, line: string, tab: string) => {
		const isInString =
			state instanceof HighlightState && state.open !== undefined;
		return getNextLineIndent.call(
			mode,
			isInString ? "string" : "start",
			line,
			tab,
		);
	};
	return mode;
}

export const openAPIModes = {
	json: openAPIMode("json5"),
	yaml: openAPIMode("yaml"),
};
