import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, describe, expect, test } from "vitest";

import {
    InputData,
    JSONSyntaxError,
    type LanguageName,
    jsonInputForTargetLanguage,
    parseJSON,
    parseJSONSamples,
    quicktype,
} from "quicktype-core";

import { main } from "../../src/index";

describe("parseJSONSamples", () => {
    test.each<[string, string, unknown[]]>([
        ["strict JSON", '{"a": [1, null]}', [{ a: [1, null] }]],
        ["a strict scalar", "5", [5]],
        [
            "comments",
            '// one\n{ /* two */ "a": 1, // three\n "b": "// #" # four\n}\n/* five */',
            [{ a: 1, b: "// #" }],
        ],
        ["trailing commas", '{"a": [1, 2,], }', [{ a: [1, 2] }]],
        [
            "unquoted keys",
            "{a: 1, $b_2: 2, café: 3, foo-bar: 4, 5: 6}",
            [{ a: 1, $b_2: 2, café: 3, "foo-bar": 4, 5: 6 }],
        ],
        [
            "strings",
            String.raw`['it\'s', "\u00e9\x41\n\/", 'a "b"', '']`,
            [["it's", "éA\n/", 'a "b"', ""]],
        ],
        ["a continued string", '["a\\\r\nb\\\nc"]', [["abc"]]],
        [
            "numbers",
            "[+1, -0x1F, .5, 5., -1e3, Infinity, -Infinity, NaN]",
            [
                [
                    1,
                    -31,
                    0.5,
                    5,
                    -1000,
                    Number.POSITIVE_INFINITY,
                    Number.NEGATIVE_INFINITY,
                    Number.NaN,
                ],
            ],
        ],
        [
            "a Python dictionary",
            "{'a': True, 'b': False, 'c': None}",
            [{ a: true, b: false, c: null }],
        ],
        ["a byte-order mark", "\ufeff{a: 1}", [{ a: 1 }]],
        [
            "JSON Lines",
            '{"a":1}\n{"a":2}\r\n\n[3]\n',
            [{ a: 1 }, { a: 2 }, [3]],
        ],
        [
            "values that span lines",
            '{\n"a": 1\n}\n{\n"a": 2\n}',
            [{ a: 1 }, { a: 2 }],
        ],
    ])("parses %s", (_name, text, expected) => {
        expect(parseJSONSamples(text)).toEqual(expected);
    });

    test("keeps a key named __proto__", () => {
        const [sample] = parseJSONSamples("{__proto__: {a: 1}}");
        expect(Object.keys(sample as object)).toEqual(["__proto__"]);
        expect(Object.getPrototypeOf(sample)).toBe(Object.prototype);
    });

    test.each<[string, string, string, number, number]>([
        ["a missing comma", '{\n  "a": 1\n  "b": 2\n}', "comma", 2, 9],
        ["a missing brace", '{\n  "a": {"b": 1\n', "closing brace", 2, 8],
        ["a missing bracket", "[1, 2", "closing bracket", 1, 1],
        ["a missing value", '{"a": }', "Expected a value", 1, 7],
        ["a key without a value", '{"a": 1, "b"}', "colon", 1, 13],
        ["an array hole", "[1,,2]", "Expected a value", 1, 4],
        ["an unquoted string", "{a: hello}", "must be in quotes: hello", 1, 5],
        ["an unclosed string", '{"a": "b\n}', "closing quote", 1, 7],
        ["an unclosed comment", "{a: 1 /* }", "comment", 1, 7],
        ["a bad escape", String.raw`["\u12g4"]`, "escape", 1, 3],
        ["values on one line", "{a: 1} {a: 2}", "after the end", 1, 8],
        ["text after JSON", "{a: 1}\nfoo", "after the end", 2, 1],
        ["nothing", "", "Expected an object or array", 1, 1],
        ["prose", "hello there", "Expected an object or array", 1, 1],
        ["code", "const x = { a: 1 }", "Expected an object or array", 1, 1],
        [
            "HTML",
            '<a href="x: y">b: c</a>',
            "Expected an object or array",
            1,
            1,
        ],
        ["YAML", "a: 1\n", "Expected an object or array", 1, 1],
    ])("reports %s", (_name, text, reason, line, column) => {
        let error: unknown;
        try {
            parseJSONSamples(text);
        } catch (e) {
            error = e;
        }

        expect(error).toBeInstanceOf(JSONSyntaxError);
        const { message, ...position } = error as JSONSyntaxError;
        expect((error as JSONSyntaxError).message).toContain(reason);
        expect(position).toMatchObject({ line, column });
    });
});

describe("parseJSON", () => {
    test("accepts JSON with comments", () => {
        expect(parseJSON('{"type": "object", /* x */ }', "test")).toEqual({
            type: "object",
        });
    });

    test("still accepts YAML that looks like JSON", () => {
        expect(parseJSON("{type: object}", "test")).toEqual({ type: "object" });
    });

    test("rejects JSON Lines", () => {
        expect(() => parseJSON("{a: 1}\n{a: 2}", "test")).toThrow(/several/);
    });
});

async function generate(lang: LanguageName, sample: string): Promise<string> {
    const jsonInput = jsonInputForTargetLanguage(lang);
    await jsonInput.addSource({ name: "Top", samples: [sample] });
    const inputData = new InputData();
    inputData.addInput(jsonInput);
    const rendererOptions = { "just-types": true };
    const { lines } = await quicktype({ inputData, lang, rendererOptions });
    return lines.join("\n");
}

describe("generated code", () => {
    const strict = '{"id": 1, "tags": ["x"], "price": 1.5}';

    test("is the same as for strict JSON", async () => {
        const forgiving = "{id: 1, tags: ['x',], price: 1.5} // comment";
        expect(await generate("typescript", forgiving)).toBe(
            await generate("typescript", strict),
        );
    });

    test("each line of JSON Lines is a sample", async () => {
        const code = await generate(
            "typescript",
            '{"a": 1}\n{"a": 2, "b": "x"}',
        );
        expect(code).toMatch(/interface Top \{\s+a: +number;\s+b\?: +string;/);
        expect(code).not.toContain("Array");
    });

    test("infinite numbers are not integers", async () => {
        expect(await generate("python", "{a: Infinity}")).toContain("float");
    });
});

describe("CLI", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "forgiving-"));

    async function runCLI(files: Record<string, string>): Promise<string> {
        const input = path.join(directory, "in");
        const out = path.join(directory, "out.go");
        fs.mkdirSync(input);
        for (const [name, text] of Object.entries(files)) {
            fs.writeFileSync(path.join(input, name), text);
        }

        await main(["--quiet", "--just-types", "--src", input, "--out", out]);
        return fs.readFileSync(out, "utf8");
    }

    afterEach(() => {
        fs.rmSync(directory, { recursive: true, force: true });
        fs.mkdirSync(directory);
    });

    test("reads each kind of file in a directory", async () => {
        const code = await runCLI({
            "commented.jsonc": '{"a": 1, /* x */ }',
            "config.json5": "{b: 'x'}",
            "events.jsonl": '{"c": 1}\n{"c": 2, "d": 3}\n',
        });
        expect(code).toMatch(/type Commented struct \{\s+A int64/);
        expect(code).toMatch(/type Config struct \{\s+B string/);
        expect(code).toMatch(/type Events struct \{[^}]*D \*int64/);
    });

    test("numbers mean the same as in strict JSON", async () => {
        const values = '"a": 1.0, "b": 9223372036854775807, "c": 2';
        const strict = await runCLI({ "top.json": `{${values}}` });
        fs.rmSync(path.join(directory, "in"), { recursive: true });
        const forgiving = await runCLI({ "top.json": `{${values},}` });
        expect(strict).toMatch(/A float64[^\n]*\s+B int64[^\n]*\s+C int64/);
        expect(forgiving).toBe(strict);
    });

    test("recovers from an error late in a big file", async () => {
        const items = Array.from({ length: 50_000 }, (_, i) => `{"n": ${i}}`);
        const code = await runCLI({ "big.json": `[${items.join(",\n")},]` });
        expect(code).toMatch(/N int64/);
    });

    test("reports where the error is", async () => {
        await expect(
            runCLI({ "bad.json": '{\n"a": 1\n"b": 2}' }),
        ).rejects.toThrow(/comma or a closing brace \(line 2, column 7\)/);
        fs.rmSync(path.join(directory, "in"), { recursive: true });
        await expect(runCLI({ "empty.json": "" })).rejects.toThrow(
            /Expected an object or array/,
        );
    });
});
