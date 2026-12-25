import type { Readable } from "readable-stream";
import { parser } from "stream-json";

import { CompressedJSON, type NumberLiteral, type Value } from "quicktype-core";

const maxForgivingLength = 100_000_000;

const methodMap: { [name: string]: string } = {
    startObject: "pushObjectContext",
    endObject: "finishObject",
    startArray: "pushArrayContext",
    endArray: "finishArray",
    startNumber: "handleStartNumber",
    numberChunk: "handleNumberChunk",
    endNumber: "handleEndNumber",
    keyValue: "setPropertyKey",
    stringValue: "commitString",
    nullValue: "commitNull",
    trueValue: "handleTrueValue",
    falseValue: "handleFalseValue",
};

export class CompressedJSONFromStream extends CompressedJSON<Readable> {
    // The text of the integer literal being parsed.  Numbers cannot nest,
    // so a single accumulator suffices.  Only consulted when the number is
    // not already classified as a double.
    private _currentIntegerString = "";

    public async parse(readStream: Readable): Promise<Value> {
        const combo = parser.asStream({ packKeys: true, packStrings: true });
        const promise = new Promise<Value>((resolve, reject) => {
            combo.on(
                "data",
                (item: { name: string; value: string | undefined }) => {
                    if (typeof methodMap[item.name] === "string") {
                        // @ts-expect-error FIXME: strongly type this
                        this[methodMap[item.name]](item.value);
                    }
                },
            );
            combo.on("end", () => {
                try {
                    resolve(this.finish());
                } catch (e) {
                    reject(e);
                }
            });
            combo.on("error", reject);
            readStream.on("error", reject);
        });
        readStream.setEncoding("utf8");
        readStream.pipe(combo);
        readStream.resume();
        return await promise;
    }

    public async parseSamples(readStream: Readable): Promise<Value[]> {
        // Keep the text, so that we can parse it again if it isn't strict
        // JSON.  Bigger inputs than this have to be strict JSON.
        let chunks: string[] | undefined = [];
        let length = 0;
        readStream.on("data", (chunk: string) => {
            length += chunk.length;
            if (length > maxForgivingLength) {
                chunks = undefined;
            }

            chunks?.push(chunk);
        });
        const ended = new Promise<void>((resolve, reject) => {
            readStream.on("end", resolve);
            readStream.on("error", reject);
        });
        // `parse` reports the error if reading fails.
        ended.catch(() => {});

        try {
            return [await this.parse(readStream)];
        } catch (e) {
            if (chunks === undefined) throw e;
        }

        // The parser stopped reading at the error.
        readStream.resume();
        await ended;
        if (chunks === undefined) {
            throw new Error(
                "Inputs this big must be strict JSON, without comments or several values",
            );
        }

        return this.parseForgiving(chunks.join(""));
    }

    protected literalIsDouble({ text, value }: NumberLiteral): boolean {
        // Decide from the literal, like for strict JSON: `1.0` is a double.
        return /^[-+]?\d+$/.test(text)
            ? !this.integerStringFits(text.replace("+", ""))
            : !/^[-+]?0x/i.test(text) || this.parsedNumberIsDouble(value);
    }

    protected handleStartNumber = (): void => {
        this.pushContext();
        this.context.currentNumberIsDouble = false;
        this._currentIntegerString = "";
    };

    protected handleNumberChunk = (s: string): void => {
        const ctx = this.context;
        if (ctx.currentNumberIsDouble) return;

        if (/[.e]/i.test(s)) {
            ctx.currentNumberIsDouble = true;
        } else {
            this._currentIntegerString += s;
        }
    };

    protected handleEndNumber(): void {
        // A whole number outside the target language's integer range must
        // be a double — the integer type could not round-trip it
        // (https://github.com/glideapps/quicktype/issues/2931).
        const isDouble =
            this.context.currentNumberIsDouble ||
            !this.integerStringFits(this._currentIntegerString);
        this.popContext();
        this.commitNumber(isDouble);
    }

    protected handleTrueValue(): void {
        this.commitBoolean(true);
    }

    protected handleFalseValue(): void {
        this.commitBoolean(false);
    }
}
