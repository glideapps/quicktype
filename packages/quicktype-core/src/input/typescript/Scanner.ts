export type TokenKind =
    | "identifier"
    | "string"
    | "number"
    | "template"
    | "regex"
    | "punctuation"
    | "end";

export interface Token {
    /** The comment right before the token. */
    documentation: string | undefined;
    end: number;
    kind: TokenKind;
    /** Whether there is a line break between the previous token and this one. */
    onNewLine: boolean;
    position: number;
    /** The value of a string, and the source text of everything else. */
    text: string;
    /** The comment after the token, if nothing else follows on the line. */
    trailingComment: string | undefined;
}

const identifierPattern =
    /[\p{ID_Start}$_#](?:[\p{ID_Continue}$\u200c\u200d])*/uy;
const numberPattern =
    /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?)n?/y;
const whitespacePattern = /[\s\uFEFF]/;

const simpleEscapes: { [character: string]: string } = {
    "0": "\0",
    b: "\b",
    f: "\f",
    n: "\n",
    r: "\r",
    t: "\t",
    v: "\v",
};

export class ScannerError extends Error {
    public constructor(
        message: string,
        public readonly position: number,
    ) {
        super(message);
    }
}

function matchAt(
    pattern: RegExp,
    source: string,
    position: number,
): string | undefined {
    pattern.lastIndex = position;
    return pattern.exec(source)?.[0];
}

/** Interpret the escape sequences in the contents of a string or template. */
export function unescapeString(raw: string): string {
    return raw.replace(
        /\\(?:u\{([\da-fA-F]+)\}|u([\da-fA-F]{4})|x([\da-fA-F]{2})|(\r\n|[\s\S]))/g,
        (_match, codePoint, unicode, hex, character) => {
            if (codePoint !== undefined) {
                const value = Number.parseInt(codePoint, 16);
                return value <= 0x10ffff ? String.fromCodePoint(value) : "";
            }

            const code = unicode ?? hex;
            if (code !== undefined) {
                return String.fromCharCode(Number.parseInt(code, 16));
            }

            // A backslash before a line break continues the line.
            if (/^[\r\n\u2028\u2029]/.test(character)) return "";
            return simpleEscapes[character] ?? character;
        },
    );
}

function findStringEnd(source: string, start: number): number {
    const quote = source[start];
    let i = start + 1;
    while (source[i] !== quote) {
        if (i >= source.length || source[i] === "\n") {
            throw new ScannerError("Unterminated string", start);
        }

        i += source[i] === "\\" ? 2 : 1;
    }

    return i + 1;
}

/** `start` is right after the `${`. The result is the position of the `}`. */
export function findSubstitutionEnd(source: string, start: number): number {
    let depth = 0;
    let i = start;
    while (i < source.length) {
        const c = source[i];
        if (c === "}" && depth === 0) return i;
        if (c === '"' || c === "'") {
            i = findStringEnd(source, i);
        } else if (c === "`") {
            i = findTemplateEnd(source, i);
        } else {
            if (c === "{") depth += 1;
            if (c === "}") depth -= 1;
            i += 1;
        }
    }

    throw new ScannerError("Unterminated template literal", start);
}

function findTemplateEnd(source: string, start: number): number {
    let i = start + 1;
    while (source[i] !== "`") {
        if (i >= source.length) {
            throw new ScannerError("Unterminated template literal", start);
        }

        if (source[i] === "\\") {
            i += 2;
        } else if (source.startsWith("${", i)) {
            i = findSubstitutionEnd(source, i + 2) + 1;
        } else {
            i += 1;
        }
    }

    return i + 1;
}

/** The result is `undefined` if there is no regular expression at `start`. */
function findRegexEnd(source: string, start: number): number | undefined {
    let inClass = false;
    let i = start + 1;
    while (i < source.length && source[i] !== "\n") {
        const c = source[i];
        if (c === "/" && !inClass) {
            return i + 1 + (matchAt(/[a-z]*/y, source, i + 1) ?? "").length;
        }

        if (c === "[") inClass = true;
        if (c === "]") inClass = false;
        i += c === "\\" ? 2 : 1;
    }

    return undefined;
}

/** A slash after one of these is a division, not a regular expression. */
function endsOperand(token: Token | undefined): boolean {
    if (token === undefined) return false;
    if (token.kind === "punctuation") return ")]}".includes(token.text);
    return token.kind !== "identifier" || token.text !== "return";
}

/** Split the part of `source` between `start` and `end` into tokens. */
export function scan(source: string, start = 0, end = source.length): Token[] {
    const tokens: Token[] = [];
    let i = start;
    let onNewLine = false;
    let documentation: string | undefined;
    // An ordinary comment only documents what comes right after it, without a
    // blank line in between.
    let plainComment: string | undefined;
    let lineBreaksAfterComment = 0;

    function addPlainComment(comment: string): void {
        if (tokens.length > 0 && !onNewLine) {
            tokens[tokens.length - 1].trailingComment = comment;
            return;
        }

        plainComment =
            plainComment === undefined
                ? comment
                : `${plainComment}\n${comment}`;
        lineBreaksAfterComment = 0;
    }

    function add(kind: TokenKind, tokenEnd: number, text?: string): void {
        tokens.push({
            documentation: documentation ?? plainComment,
            end: tokenEnd,
            kind,
            onNewLine,
            position: i,
            text: text ?? source.slice(i, tokenEnd),
            trailingComment: undefined,
        });
        documentation = undefined;
        plainComment = undefined;
        onNewLine = false;
        i = tokenEnd;
    }

    while (i < end) {
        const c = source[i];
        if (whitespacePattern.test(c)) {
            if (c === "\n") {
                onNewLine = true;
                lineBreaksAfterComment += 1;
                if (lineBreaksAfterComment > 1) plainComment = undefined;
            }

            i += 1;
            continue;
        }

        if (source.startsWith("//", i) || source.startsWith("#!", i)) {
            const lineBreak = source.indexOf("\n", i);
            const lineEnd = lineBreak < 0 ? end : Math.min(lineBreak, end);
            if (c === "/") addPlainComment(source.slice(i, lineEnd));
            i = lineEnd;
            continue;
        }

        if (source.startsWith("/*", i)) {
            const close = source.indexOf("*/", i + 2);
            if (close < 0) throw new ScannerError("Unterminated comment", i);
            const comment = source.slice(i, close + 2);
            if (/^\/\*\*[^/]/.test(comment)) documentation = comment;
            else addPlainComment(comment);
            if (comment.includes("\n")) onNewLine = true;
            i = close + 2;
            continue;
        }

        if (c === '"' || c === "'") {
            const stringEnd = findStringEnd(source, i);
            const raw = source.slice(i + 1, stringEnd - 1);
            add("string", stringEnd, unescapeString(raw));
            continue;
        }

        if (c === "`") {
            add("template", findTemplateEnd(source, i));
            continue;
        }

        if (c === "/" && !endsOperand(tokens[tokens.length - 1])) {
            const regexEnd = findRegexEnd(source, i);
            if (regexEnd !== undefined) {
                add("regex", regexEnd);
                continue;
            }
        }

        const number = matchAt(numberPattern, source, i);
        if (number !== undefined) {
            add("number", i + number.length);
            continue;
        }

        const identifier = matchAt(identifierPattern, source, i);
        if (identifier !== undefined) {
            add("identifier", i + identifier.length);
            continue;
        }

        if (source.startsWith("...", i)) {
            add("punctuation", i + 3);
        } else if (source.startsWith("=>", i)) {
            add("punctuation", i + 2);
        } else {
            add("punctuation", i + 1);
        }
    }

    add("end", i, "");
    return tokens;
}
