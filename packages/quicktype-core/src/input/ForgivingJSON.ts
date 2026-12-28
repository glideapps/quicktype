/**
 * A syntax error in JSON.  `line` and `column` start at 1.
 */
export class JSONSyntaxError extends SyntaxError {
    public constructor(
        /** The message without the position. */
        public readonly reason: string,
        public readonly line: number,
        public readonly column: number,
    ) {
        super(`${reason} (line ${line}, column ${column})`);
        this.name = "JSONSyntaxError";
    }
}

/**
 * Makes the value for a number.  `literal` is how the input spells it,
 * which `value` cannot always tell: `1.0` and `1` are the same number.
 */
export type NumberMaker = (literal: string, value: number) => unknown;

const wordValues = new Map<string, unknown>([
    ["true", true],
    ["false", false],
    ["null", null],
    // Python
    ["True", true],
    ["False", false],
    ["None", null],
]);

const simpleEscapes: Record<string, string> = {
    b: "\b",
    f: "\f",
    n: "\n",
    r: "\r",
    t: "\t",
    v: "\v",
    "0": "\0",
};

const triviaRegExp = /(?:\s+|\/\/.*|#.*|\/\*[\s\S]*?\*\/)*/y;
const numberRegExp =
    /[-+]?(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|Infinity|NaN)(?![\w$.])/y;
const wordRegExp = /[\p{L}\p{Nl}$_][\p{L}\p{N}\p{M}$_-]*/uy;
const hexRegExp = /^[0-9a-fA-F]+$/;

function numberFromLiteral(literal: string): number {
    const magnitude = Number(literal.replace(/^[-+]/, ""));
    return literal.startsWith("-") ? -magnitude : magnitude;
}

function positionOf(
    text: string,
    offset: number,
): { column: number; line: number } {
    const lines = text.slice(0, offset).split(/\r\n|\n|\r/);
    return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

/**
 * Parses JSON the way people write it by hand, and JSON Lines.  On top of
 * JSON, it accepts JSON5 (comments, trailing commas, unquoted keys, single
 * quotes, more ways to write numbers), `#` comments, and Python's `True`,
 * `False` and `None`.
 */
class ForgivingJSONParser {
    private _offset = 0;

    public constructor(
        private readonly _text: string,
        private readonly _makeNumber: NumberMaker,
        /** Whether to make a `LocatedJSON` of each value */
        private readonly _locate = false,
    ) {}

    public parseSamples(): unknown[] {
        const samples: unknown[] = [];
        this.skipTrivia();
        do {
            const c = this._text[this._offset];
            if (c !== "{" && c !== "[") {
                this.fail(
                    samples.length === 0
                        ? "Expected an object or array"
                        : "Unexpected text after the end of the JSON",
                );
            }

            samples.push(this.parseValue());

            const end = this._offset;
            this.skipTrivia();
            // Several values must be on separate lines, as in JSON Lines.
            if (
                this._offset < this._text.length &&
                !/[\n\r]/.test(this._text.slice(end, this._offset))
            ) {
                this.fail("Unexpected text after the end of the JSON");
            }
        } while (this._offset < this._text.length);

        return samples;
    }

    private fail(reason: string, offset = this._offset): never {
        const { line, column } = positionOf(this._text, offset);
        throw new JSONSyntaxError(reason, line, column);
    }

    private match(regExp: RegExp): string | undefined {
        regExp.lastIndex = this._offset;
        const match = regExp.exec(this._text);
        if (match === null) return undefined;
        this._offset += match[0].length;
        return match[0];
    }

    private skipTrivia(): void {
        this.match(triviaRegExp);
        if (this._text.startsWith("/*", this._offset)) {
            this.fail("This comment is never closed");
        }
    }

    private parseValue(): unknown {
        if (!this._locate) return this.parseBareValue();
        const start = this._offset;
        const value = this.parseBareValue();
        return { value, start, end: this._offset };
    }

    private parseBareValue(): unknown {
        const c = this._text[this._offset];
        if (c === "{") return this.parseObject();
        if (c === "[") return this.parseArray();
        if (c === '"' || c === "'") return this.parseString();

        const start = this._offset;
        const literal = this.match(numberRegExp);
        if (literal !== undefined) {
            return this._makeNumber(literal, numberFromLiteral(literal));
        }

        const word = this.match(wordRegExp);
        if (word === undefined) return this.fail("Expected a value");
        if (!wordValues.has(word)) {
            return this.fail(`Text must be in quotes: ${word}`, start);
        }

        return wordValues.get(word);
    }

    private parseObject(): unknown {
        const start = this._offset;
        const object: Record<string, unknown> = {};
        this._offset += 1;
        this.skipTrivia();
        while (!this.atEnd("}", "brace", start)) {
            const key = this.parseKey();
            this.skipTrivia();
            if (this._text[this._offset] !== ":") {
                this.fail("Expected a colon after the key");
            }

            this._offset += 1;
            this.skipTrivia();
            // Plain assignment would not add a property named `__proto__`.
            Object.defineProperty(object, key, {
                value: this.parseValue(),
                configurable: true,
                enumerable: true,
                writable: true,
            });
            this.parseSeparator("}", "brace", start);
        }

        return object;
    }

    private parseArray(): unknown {
        const start = this._offset;
        const array: unknown[] = [];
        this._offset += 1;
        this.skipTrivia();
        while (!this.atEnd("]", "bracket", start)) {
            array.push(this.parseValue());
            this.parseSeparator("]", "bracket", start);
        }

        return array;
    }

    private atEnd(closing: string, name: string, start: number): boolean {
        if (this._offset >= this._text.length) {
            this.fail(`Missing a closing ${name} for this one`, start);
        }

        if (this._text[this._offset] !== closing) return false;
        this._offset += 1;
        return true;
    }

    private parseSeparator(closing: string, name: string, start: number): void {
        const end = this._offset;
        this.skipTrivia();
        const c = this._text[this._offset];
        if (c === ",") {
            this._offset += 1;
            this.skipTrivia();
        } else if (c === undefined) {
            this.fail(`Missing a closing ${name} for this one`, start);
        } else if (c !== closing) {
            this.fail(`Expected a comma or a closing ${name}`, end);
        }
    }

    private parseKey(): string {
        const c = this._text[this._offset];
        if (c === '"' || c === "'") return this.parseString();
        return (
            this.match(wordRegExp) ??
            this.match(/\d+/y) ??
            this.fail("Expected a key")
        );
    }

    private parseString(): string {
        const start = this._offset;
        const quote = this._text[start];
        let result = "";
        let chunkStart = start + 1;
        for (let i = chunkStart; ; i++) {
            const c = this._text[i];
            if (c === undefined || c === "\n" || c === "\r") {
                return this.fail("This text has no closing quote", start);
            }

            if (c === quote) {
                this._offset = i + 1;
                return result + this._text.slice(chunkStart, i);
            }

            if (c !== "\\") continue;

            result += this._text.slice(chunkStart, i);
            i += 1;
            const escaped = this._text[i];
            if (escaped === "u" || escaped === "x") {
                const length = escaped === "u" ? 4 : 2;
                const hex = this._text.slice(i + 1, i + 1 + length);
                if (hex.length !== length || !hexRegExp.test(hex)) {
                    this.fail("Invalid escape sequence", i - 1);
                }

                result += String.fromCharCode(Number.parseInt(hex, 16));
                i += length;
            } else if (escaped === "\r" && this._text[i + 1] === "\n") {
                // A backslash at the end of a line continues the text.
                i += 1;
            } else if (escaped !== "\n" && escaped !== "\r") {
                result += simpleEscapes[escaped] ?? escaped ?? "";
            }

            chunkStart = i + 1;
        }
    }
}

/**
 * Parses forgiving JSON or JSON Lines.  Returns more than one value for JSON
 * Lines.
 */
export function parseForgivingJSON(
    text: string,
    makeNumber: NumberMaker = (_literal, value) => value,
): unknown[] {
    return new ForgivingJSONParser(text, makeNumber).parseSamples();
}

/**
 * Parses everything quicktype accepts as JSON data: JSON, JSON5 and JSON
 * Lines.  Returns the samples in the text, which is one value unless the text
 * is JSON Lines.  Throws a `JSONSyntaxError` if the text is none of these.
 */
export function parseJSONSamples(text: string): unknown[] {
    try {
        return [JSON.parse(text)];
    } catch {
        return parseForgivingJSON(text);
    }
}

/** A JSON value and where it is in the text. */
export interface LocatedJSON {
    /** The offset after the last character. */
    end: number;
    start: number;
    value:
        | LocatedJSON[]
        | { [name: string]: LocatedJSON }
        | boolean
        | number
        | string
        | null;
}

/** Like `parseJSONSamples`, but tells where each value is. */
export function locateJSONSamples(text: string): LocatedJSON[] {
    const parser = new ForgivingJSONParser(text, (_literal, v) => v, true);
    return parser.parseSamples() as LocatedJSON[];
}
