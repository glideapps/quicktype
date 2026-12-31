import {
    InputData,
    jsonInputForTargetLanguage,
    quicktype,
    sourcesFromPostmanCollection,
} from "quicktype-core";
import { describe, expect, test } from "vitest";

function request(name: string, ...bodies: unknown[]) {
    return {
        name,
        request: { method: "GET", url: { raw: `https://example.com/${name}` } },
        response: bodies.map((body) => ({ body: JSON.stringify(body) })),
    };
}

function folder(name: string, ...item: unknown[]) {
    return { name, item };
}

function sourcesFor(...item: unknown[]) {
    const collection = { info: { name: "Shop" }, item };
    return sourcesFromPostmanCollection(JSON.stringify(collection)).sources;
}

function namesFor(...item: unknown[]): string[] {
    return sourcesFor(...item).map(({ name }) => name);
}

describe("Postman requests with the same name", () => {
    test("become separate types if they are in different folders", async () => {
        const jsonInput = jsonInputForTargetLanguage("typescript");
        for (const source of sourcesFor(
            folder("Users", request("Get", { email: "a@example.com" })),
            folder("Orders", request("Get", { total: 2.5 })),
        )) {
            await jsonInput.addSource(source);
        }

        const inputData = new InputData();
        inputData.addInput(jsonInput);
        const { lines } = await quicktype({
            inputData,
            lang: "typescript",
            fixedTopLevels: true,
            rendererOptions: { "just-types": "true" },
        });
        const output = lines.join("\n");

        expect(output).toMatch(
            /export interface UsersGet \{\s+email: string;\s+\}/,
        );
        expect(output).toMatch(
            /export interface OrdersGet \{\s+total: number;\s+\}/,
        );
    });

    test("get only as many folder names as they need", () => {
        expect(
            namesFor(
                folder("v1", folder("Users", request("List", 1))),
                folder("v2", folder("Users", request("List", 2))),
                folder("v2", folder("Orders", request("List", 3))),
            ),
        ).toEqual(["v1 - Users - List", "v2 - Users - List", "Orders - List"]);
    });

    test("keep the plain name outside of folders", () => {
        expect(
            namesFor(request("List", 1), folder("Users", request("List", 2))),
        ).toEqual(["List", "Users - List"]);
    });

    test("do not take the name of a request that looks like a path", () => {
        expect(
            namesFor(
                request("Users/List", 1),
                folder("Users", request("List", 2)),
                folder("Orders", request("List", 3)),
            ),
        ).toEqual(["Users/List", "Users - List", "Orders - List"]);
    });

    test("share a name within a folder", () => {
        expect(
            namesFor(
                folder("Users", request("List", 1), request("List", 2)),
                folder("Orders", request("List", 3)),
            ),
        ).toEqual(["Users - List", "Users - List", "Orders - List"]);
    });

    test("do not count if they have no sample responses", () => {
        expect(
            namesFor(
                folder("Users", request("List", 1)),
                folder("Orders", request("List")),
            ),
        ).toEqual(["List"]);
    });
});

test("Postman requests with different names keep them", () => {
    expect(
        namesFor(
            folder("Users", request("List users", 1)),
            folder("Orders", request("List orders", 2)),
        ),
    ).toEqual(["List users", "List orders"]);
});
