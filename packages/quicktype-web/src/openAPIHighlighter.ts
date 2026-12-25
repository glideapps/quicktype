/**
 * Highlights OpenAPI documents, both as input and as output. Ace's YAML mode
 * leaves paths and `$ref` without color, and knows nothing about OpenAPI.
 *
 * JSON is YAML in flow style, so this handles both. It keeps track of where a
 * line is in the document, to tell the keywords of OpenAPI from the names
 * people choose: a property can be called `type` or `get`.
 */

export interface Token {
	type: string;
	value: string;
}

/** What a key is, which is also its color. See `#source` in index.css. */
type KeyKind =
	| "keyword"
	| "method"
	| "path"
	| "status"
	| "schema"
	| "property"
	| "name"
	| "data";

const keyTokens: Record<KeyKind, string> = {
	keyword: "variable",
	method: "openapi.method",
	path: "openapi.path",
	status: "openapi.status",
	schema: "openapi.schema",
	property: "openapi.property",
	name: "openapi.property",
	data: "variable",
};

interface KeyFrame {
	kind: KeyKind;
	key: string;
	/** The column of a key in block style */
	indent: number;
	/** What the keys in this one are, if people choose them */
	children?: KeyKind;
}

/** An open `{` or `[` */
interface FlowFrame {
	flow: "{" | "[";
}

type Frame = KeyFrame | FlowFrame;

/** A string that continues on the next line */
type OpenScalar = { quote: string; token: string } | { indent: number };

const methods = new Set([
	"get",
	"put",
	"post",
	"delete",
	"options",
	"head",
	"patch",
	"trace",
	"query",
]);

/** The keywords whose children have names that people choose */
const namedChildren = new Map<string, KeyKind>([
	["paths", "path"],
	["pathItems", "path"],
	["webhooks", "path"],
	["schemas", "schema"],
	["definitions", "schema"],
	["$defs", "schema"],
	["properties", "property"],
	["patternProperties", "property"],
	["dependentSchemas", "property"],
	["responses", "status"],
	["callbacks", "name"],
	["content", "name"],
	["encoding", "name"],
	["headers", "name"],
	["links", "name"],
	["mapping", "name"],
	["requestBodies", "name"],
	["scopes", "name"],
	["securityDefinitions", "name"],
	["securitySchemes", "name"],
	["variables", "name"],
]);

/** The keywords that contain data, in which nothing is a keyword */
const dataKeywords = new Set([
	"const",
	"default",
	"enum",
	"example",
	"examples",
	"security",
]);

function isKeyFrame(frame: Frame): frame is KeyFrame {
	return "key" in frame;
}

function parentKey(frames: readonly Frame[]): KeyFrame | undefined {
	for (let i = frames.length - 1; i >= 0; i--) {
		const frame = frames[i];
		if (isKeyFrame(frame)) return frame;
	}
	return undefined;
}

function keyFrame(
	frames: readonly Frame[],
	key: string,
	indent: number,
): KeyFrame {
	const parent = parentKey(frames);
	if (parent?.kind === "data") return { kind: "data", key, indent };

	const kind = parent?.children;
	if (kind !== undefined) {
		if (kind === "path" && key.startsWith("x-")) {
			return { kind: "data", key, indent };
		}
		// A callback has a name, and contains paths.
		const children = parent?.key === "callbacks" ? "path" : undefined;
		return { kind, key, indent, children };
	}

	if (key.startsWith("x-") || dataKeywords.has(key)) {
		return { kind: "data", key, indent };
	}
	if (parent?.kind === "path" && methods.has(key)) {
		return { kind: "method", key, indent };
	}

	// The reusable parts of the document are at the top or in `components`.
	const isReusable =
		parent === undefined ||
		(parent.key === "components" && parent.kind === "keyword");
	const children =
		isReusable && (key === "responses" || key === "parameters")
			? "name"
			: namedChildren.get(key);
	return { kind: "keyword", key, indent, children };
}

function plainToken(text: string): string {
	if (/^(?:true|false|null|~)$/i.test(text)) return "constant.language";
	if (/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(text)) {
		return "constant.numeric";
	}
	return "string";
}

const doubleQuoted = /"(?:[^"\\]|\\.)*"/y;
const singleQuoted = /'(?:[^']|'')*'/y;
const colon = /\s*:(?=\s|$)/y;
const flowColon = /\s*:/y;
const plainStart = String.raw`(?:[^\s\-?:,[\]{}#&*!|>'"%@${"`"}]|[-?:](?=\S))`;
const blockKey = new RegExp(
	String.raw`${plainStart}(?:[^\s:#]|:(?=\S)|\s+(?![\s:#])|(?<=\S)#)*(?=\s*:(?:\s|$))`,
	"y",
);
const flowKey = new RegExp(
	String.raw`${plainStart}(?:[^\s:#,[\]{}]|:(?=[^\s,[\]{}])|\s+(?![\s:#,[\]{}])|(?<=\S)#)*(?=\s*:(?:[\s,[\]{}]|$))`,
	"y",
);
const blockPlain = /(?:[^\s#]|(?<=\S)#|\s+(?![\s#]))+/y;
const flowPlain = /(?:[^\s#,[\]{}:]|:(?=[^\s,[\]{}])|(?<=\S)#|\s+(?![\s#,[\]{}:]))+/y;
const blockScalar = /[|>][-+\d]*(?=\s*(?:\s#.*)?$)/y;
const reference = /(?:[&*][^\s,[\]{}]+|![^\s,[\]{}]*)/y;
const space = /\s+/y;

function match(regex: RegExp, line: string, at: number): string | undefined {
	regex.lastIndex = at;
	return regex.exec(line)?.[0];
}

/** Like ace, give up on the colors of very long lines, such as minified JSON. */
const maxTokensInLine = 2000;

export class HighlightState {
	private text?: string;

	constructor(
		readonly frames: readonly Frame[] = [],
		readonly open?: OpenScalar,
	) {}

	/** Ace compares states as strings, to see which lines it has to redo. */
	toString(): string {
		this.text ??= JSON.stringify([this.frames, this.open]);
		return this.text;
	}
}

class LineHighlighter {
	readonly tokens: Token[] = [];
	private frames: Frame[];
	private open?: OpenScalar;
	private at = 0;

	constructor(
		private readonly line: string,
		state: HighlightState,
	) {
		this.frames = [...state.frames];
		this.open = state.open;
	}

	run(): HighlightState {
		if (this.continueScalar()) return this.state;

		if (!this.isInFlow && /^(?:---|\.\.\.)(?:\s|$)/.test(this.line)) {
			this.frames = [];
			this.add("comment", this.line.slice(0, 3));
		}
		this.addDashes();
		while (this.at < this.line.length) {
			if (this.tokens.length >= maxTokensInLine) {
				this.add("text", this.line.slice(this.at));
				break;
			}
			this.next();
		}
		return this.state;
	}

	private get state(): HighlightState {
		return new HighlightState(this.frames, this.open);
	}

	private get isInFlow(): boolean {
		return this.frames.some((frame) => !isKeyFrame(frame));
	}

	private add(type: string, value: string): void {
		if (value === "") return;
		this.at += value.length;
		const last = this.tokens[this.tokens.length - 1];
		if (last?.type === type && !type.startsWith("paren")) {
			last.value += value;
		} else {
			this.tokens.push({ type, value });
		}
	}

	private addSpace(): void {
		this.add("text", match(space, this.line, this.at) ?? "");
	}

	/** Returns whether the whole line belongs to a string from a line before. */
	private continueScalar(): boolean {
		const { open } = this;
		if (open === undefined) return false;

		if ("indent" in open) {
			const indent = this.line.search(/\S/);
			if (indent === -1 || indent > open.indent) {
				this.add("string", this.line);
				return true;
			}
			this.open = undefined;
			return false;
		}

		const rest = open.quote === '"' ? /(?:[^"\\]|\\.)*"/y : /(?:[^']|'')*'/y;
		const end = match(rest, this.line, 0);
		this.add(open.token, end ?? this.line);
		if (end === undefined) return true;
		this.open = undefined;
		return false;
	}

	/** Forgets the keys that a line at this column is not in. */
	private closeBlocks(indent: number, isDash: boolean): void {
		while (this.frames.length > 0) {
			const frame = this.frames[this.frames.length - 1];
			if (!isKeyFrame(frame)) return;
			// `- x` can be at the same column as the key it belongs to.
			if (isDash ? frame.indent <= indent : frame.indent < indent) return;
			this.frames.pop();
		}
	}

	private addDashes(): void {
		if (this.isInFlow || this.at > 0) return;
		this.addSpace();
		while (/^-(?:\s|$)/.test(this.line.slice(this.at, this.at + 2))) {
			this.closeBlocks(this.at, true);
			this.add("punctuation", "-");
			this.addSpace();
		}
	}

	private next(): void {
		const { line, at } = this;
		const char = line[at];

		if (/\s/.test(char)) return this.addSpace();
		if (char === "#" && (at === 0 || /\s/.test(line[at - 1]))) {
			return this.add("comment", line.slice(at));
		}
		if (char === "{" || char === "[") {
			this.frames.push({ flow: char });
			return this.add("paren.lparen", char);
		}
		if (this.isInFlow && this.addFlowEnd(char)) return;
		if (this.addKey()) return;

		const value = match(reference, line, at);
		if (value !== undefined) return this.add("constant.language", value);
		if (char === '"' || char === "'") return this.addQuoted(char);

		if (!this.isInFlow) {
			const start = match(blockScalar, line, at);
			if (start !== undefined) {
				this.open = { indent: parentKey(this.frames)?.indent ?? -1 };
				return this.add("punctuation", start);
			}
		}

		const plain = match(this.isInFlow ? flowPlain : blockPlain, line, at);
		if (plain === undefined) return this.add("text", char);
		this.addValue(plain, "", plainToken(plain));
	}

	private addFlowEnd(char: string): boolean {
		if (char === ",") {
			this.closeFlowKey();
			this.add("punctuation", char);
			return true;
		}
		if (char !== "}" && char !== "]") return false;
		this.closeFlowKey();
		this.frames.pop();
		this.add("paren.rparen", char);
		return true;
	}

	private closeFlowKey(): void {
		const last = this.frames[this.frames.length - 1];
		if (last !== undefined && isKeyFrame(last)) this.frames.pop();
	}

	private addKey(): boolean {
		const { line, at, isInFlow } = this;
		const quoted =
			match(doubleQuoted, line, at) ?? match(singleQuoted, line, at);
		const text = quoted ?? match(isInFlow ? flowKey : blockKey, line, at);
		if (text === undefined) return false;

		const isJSONKey = isInFlow && quoted !== undefined;
		const separator = match(
			isJSONKey ? flowColon : colon,
			line,
			at + text.length,
		);
		if (separator === undefined && quoted !== undefined) return false;

		if (isInFlow) this.closeFlowKey();
		else this.closeBlocks(at, false);

		const quote = quoted === undefined ? "" : text[0];
		const key = quote === "" ? text : text.slice(1, -1);
		const frame = keyFrame(this.frames, key, at);
		this.frames.push(frame);

		const token = keyTokens[frame.kind];
		if (frame.kind === "path") {
			this.add(token, quote);
			for (const part of key.split(/(\{[^{}]*\})/)) {
				this.add(part.startsWith("{") ? "openapi.parameter" : token, part);
			}
			this.add(token, quote);
		} else {
			this.add(token, text);
		}
		this.add("punctuation", separator ?? "");
		return true;
	}

	private addQuoted(quote: string): void {
		const { line, at } = this;
		const regex = quote === '"' ? doubleQuoted : singleQuoted;
		const text = match(regex, line, at);
		if (text === undefined) {
			this.open = { quote, token: "string" };
			return this.add("string", line.slice(at));
		}
		this.addValue(text.slice(1, -1), quote, "string");
	}

	private addValue(text: string, quote: string, token: string): void {
		const parent = parentKey(this.frames);
		const isData = parent === undefined || parent.kind === "data";

		if (!isData && (parent.key === "$ref" || text.startsWith("#/"))) {
			// The type gets the same color as where it's defined.
			const nameStart = text.lastIndexOf("/") + 1;
			this.add("string", quote + text.slice(0, nameStart));
			this.add("openapi.schema", text.slice(nameStart));
			return this.add("string", quote);
		}
		if (parent?.kind === "keyword") {
			if (parent.key === "type") token = "openapi.type";
			if (parent.key === "required" && token === "string") {
				token = "openapi.property";
			}
		}
		this.add(token, quote + text + quote);
	}
}

/** Has the part of ace's `Tokenizer` that the editor uses */
export const openAPITokenizer = {
	getLineTokens(
		line: string,
		state?: unknown,
	): { tokens: Token[]; state: HighlightState } {
		const highlighter = new LineHighlighter(
			line,
			state instanceof HighlightState ? state : new HighlightState(),
		);
		const nextState = highlighter.run();
		return { tokens: highlighter.tokens, state: nextState };
	},
};
