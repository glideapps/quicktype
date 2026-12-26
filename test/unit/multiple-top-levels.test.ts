import {
    InputData,
    jsonInputForTargetLanguage,
    quicktype,
} from "quicktype-core";
import { expect, test } from "vitest";

// A fixture round-trips one top level at a time. Here both converters must
// work in the same generated module, regardless of source order.
const person = { name: "Person", samples: ['{"name":"Alice"}'] };
const scores = { name: "Scores", samples: ["[1,2,3]"] };

test.each([
    { first: person, second: scores },
    { first: scores, second: person },
])("round-trips independent top levels ($first.name then $second.name)", async ({
    first,
    second,
}) => {
    const input = jsonInputForTargetLanguage("javascript");
    await input.addSource(first);
    await input.addSource(second);
    const inputData = new InputData();
    inputData.addInput(input);

    const { lines } = await quicktype({ inputData, lang: "javascript" });
    const generated = { exports: {} };
    const loadModule = new Function("module", lines.join("\n"));
    loadModule(generated);
    const convert = generated.exports as {
        toPerson: (json: string) => unknown;
        personToJson: (value: unknown) => string;
        toScores: (json: string) => unknown;
        scoresToJson: (value: unknown) => string;
    };

    const parsedPerson = convert.toPerson(person.samples[0]);
    const parsedScores = convert.toScores(scores.samples[0]);
    expect(JSON.parse(convert.personToJson(parsedPerson))).toEqual({
        name: "Alice",
    });
    expect(JSON.parse(convert.scoresToJson(parsedScores))).toEqual([1, 2, 3]);
    expect(() => convert.toPerson(scores.samples[0])).toThrow();
    expect(() => convert.toScores(person.samples[0])).toThrow();
});
