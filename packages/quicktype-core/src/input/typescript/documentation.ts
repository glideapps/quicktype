/** What a comment adds to the JSON Schema of the type it's on. */
export interface Documentation {
    isIgnored: boolean;
    isNullable: boolean;
    /** JSON Schema keywords for array items: `@items.type integer` */
    itemKeywords: { [name: string]: unknown };
    keywords: { [name: string]: unknown };
}

type ValueKind = "text" | "json" | "number" | "boolean" | "type";

const keywordKinds: ReadonlyMap<string, ValueKind> = new Map<string, ValueKind>(
    [
        ["$comment", "text"],
        ["default", "json"],
        ["description", "text"],
        ["exclusiveMaximum", "number"],
        ["exclusiveMinimum", "number"],
        ["format", "text"],
        ["maximum", "number"],
        ["maxItems", "number"],
        ["maxLength", "number"],
        ["maxProperties", "number"],
        ["minimum", "number"],
        ["minItems", "number"],
        ["minLength", "number"],
        ["minProperties", "number"],
        ["multipleOf", "number"],
        ["pattern", "text"],
        ["title", "text"],
        ["type", "type"],
        ["uniqueItems", "boolean"],
    ],
);

const typeNames: ReadonlySet<string> = new Set([
    "array",
    "boolean",
    "integer",
    "null",
    "number",
    "object",
    "string",
]);

function parseJSON(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return undefined;
    }
}

/** The result is `undefined` if the text is not a valid value. */
function parseValue(kind: ValueKind, text: string): unknown {
    const json = parseJSON(text);
    switch (kind) {
        case "number":
            return typeof json === "number" ? json : undefined;
        case "boolean":
            return text === "" ? true : typeof json === "boolean" && json;
        case "json":
            return json === undefined ? text : json;
        case "text":
            return typeof json === "string" ? json : text;
        case "type": {
            // Other JSDoc types, such as `{Person}`, mean nothing in a schema.
            const name = text.replace(/^\{([^{}]*)\}/, "$1").trim();
            return typeNames.has(name) ? name : undefined;
        }
    }
}

// Instructions to tools
const directivePattern =
    /^(?:@ts-|biome-|c8 |cspell|eslint|istanbul |jshint|jslint|prettier-|sourceMappingURL|tslint|v8 |#(?:end)?region|<\w)/;

/** The text of an ordinary comment, without lines that aren't prose. */
function textOfPlainComment(comment: string): string {
    return comment
        .replace(/\*\/[ \t]*$/gm, "")
        .split(/\r?\n/)
        .map((line) => line.replace(/^\s*(?:\/\/+|\/\*+|\*+)? ?/, "").trimEnd())
        .filter((line) => {
            const text = line.trim();
            if (text === "") return true;
            const isCode = /[;{}]$/.test(text);
            const hasWords = /[\p{L}\p{N}]/u.test(text);
            return hasWords && !isCode && !directivePattern.test(text);
        })
        .join("\n")
        .trim();
}

export function parseDocumentation(comment: string | undefined): Documentation {
    const result: Documentation = {
        isIgnored: false,
        isNullable: false,
        itemKeywords: {},
        keywords: {},
    };
    if (comment === undefined) return result;

    // Tags only have a meaning in JSDoc comments.
    if (!comment.startsWith("/**")) {
        const text = textOfPlainComment(comment);
        if (text !== "") result.keywords.description = text;
        return result;
    }

    const text = comment
        .slice(3, -2)
        .split(/\r?\n/)
        .map((line) => line.replace(/^\s*\*? ?/, "").replace(/\s+$/, ""))
        .join("\n");

    // Tags are at the start of a line.
    const [description, ...tags] = text.split(/(?:^|\n)[ \t]*@(?=[\w$])/);
    const trimmedDescription = description.trim();
    if (trimmedDescription !== "") {
        result.keywords.description = trimmedDescription;
    }

    for (const tag of tags) {
        const match = /^(?:TJS-)?([\w$]+)(?:\.(\w+))?\s*([\s\S]*)$/.exec(tag);
        if (match === null) continue;

        const isItems = match[1] === "items" && match[2] !== undefined;
        let name = isItems ? match[2] : match[1];
        if (name === "ignore") result.isIgnored = true;
        if (name === "nullable") result.isNullable = true;
        if (name === "asType") name = "type";

        const kind = keywordKinds.get(name);
        if (kind === undefined) continue;
        const value = parseValue(kind, match[3].trim());
        if (value === undefined) continue;
        (isItems ? result.itemKeywords : result.keywords)[name] = value;
    }

    return result;
}
