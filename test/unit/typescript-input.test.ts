import * as fs from "node:fs";
import * as path from "node:path";

import {
    FetchingJSONSchemaStore,
    InputData,
    JSONSchemaInput,
    quicktype,
} from "quicktype-core";
import { schemaForTypeScriptSources } from "quicktype-typescript-input";
import { afterAll, describe, expect, test } from "vitest";

// schemaForTypeScriptSources compiles with `rootDir: "."`, so the input files
// must live under the current working directory (the repository root when
// vitest runs). Use a temp directory inside the repository and pass paths
// relative to the working directory.
const temporaryDirectory = fs.mkdtempSync(
    path.join(process.cwd(), ".tmp-typescript-input-test-"),
);

afterAll(() => {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});

let uniqueFileIndex = 0;

function schemaSourceForSource(source: string) {
    const fileName = path.join(
        path.relative(process.cwd(), temporaryDirectory),
        `input-${uniqueFileIndex++}.ts`,
    );
    fs.writeFileSync(fileName, source);
    return schemaForTypeScriptSources([fileName]);
}

function schemaForSource(source: string) {
    const result = schemaSourceForSource(source);
    return {
        name: result.name ?? "",
        schema: JSON.parse(result.schema),
        uris: result.uris,
    };
}

async function swiftForSource(source: string): Promise<string> {
    const schemaInput = new JSONSchemaInput(undefined);
    await schemaInput.addSource(schemaSourceForSource(source));

    const inputData = new InputData();
    inputData.addInput(schemaInput);

    const result = await quicktype({ inputData, lang: "swift" });
    return result.lines.join("\n");
}

async function generateTypeScriptForSource(source: string): Promise<string> {
    const schemaInput = new JSONSchemaInput(new FetchingJSONSchemaStore());
    await schemaInput.addSource(schemaSourceForSource(source));
    const inputData = new InputData();
    inputData.addInput(schemaInput);

    const result = await quicktype({
        inputData,
        lang: "typescript",
        rendererOptions: { "just-types": true, "prefer-unions": false },
    });
    return result.lines.join("\n");
}

describe("schemaForTypeScriptSources", () => {
    test("preserves class property declaration order in generated output", async () => {
        const output = await swiftForSource(`
            class A {
                name: string;
                age: number;
            }
        `);

        const nameIndex = output.indexOf("let name: String");
        const ageIndex = output.indexOf("let age: Double");
        expect(nameIndex).toBeGreaterThanOrEqual(0);
        expect(ageIndex).toBeGreaterThanOrEqual(0);
        expect(nameIndex).toBeLessThan(ageIndex);
    });

    test("converts a simple interface", () => {
        const { schema, uris } = schemaForSource(`
            export interface Person {
                name: string;
                age?: number;
            }
        `);

        const person = schema.definitions.Person;
        expect(person.type).toBe("object");
        expect(person.properties.name.type).toBe("string");
        expect(person.properties.age.type).toBe("number");
        expect(person.required).toEqual(["name"]);
        expect(person.additionalProperties).toBe(false);
        expect(uris).toEqual(["#/definitions/"]);
    });

    test("a #TopLevel marker selects the top-level type and is stripped", () => {
        const { name, schema, uris } = schemaForSource(`
            /**
             * The root type. #TopLevel
             */
            export interface Root {
                id: number;
                child: Child;
            }

            export interface Child {
                label: string;
            }
        `);

        expect(name).toBe("Root");
        expect(uris).toEqual(["#/definitions/Root"]);
        expect(schema.definitions.Root.description).not.toContain("#TopLevel");
    });

    test("export default types are rewritten to a named ref", () => {
        const { name, schema } = schemaForSource(`
            export default interface Person {
                name: string;
            }
        `);

        expect(name).toBe("Person");
        expect(schema.definitions.default).toEqual({
            $ref: "#/definitions/Person",
        });
        expect(schema.definitions.Person.type).toBe("object");
    });

    // https://github.com/glideapps/quicktype/issues/2695
    test("strips braces from JSDoc type annotations", () => {
        const { schema } = schemaForSource(`
            export type Person = {
                /**
                 * @type {string}
                 * @memberOf {Person}
                 */
                name: string;
            };

            export type MemberInfo = Required<Person>;
        `);

        expect(schema.definitions.Person.properties.name.type).toBe("string");
    });

    test("ordinary comments become descriptions", () => {
        const { schema } = schemaForSource(`
            // Copyright, not about the type

            // Someone we know,
            // or used to know.
            interface Person { // not about the name
                // The full name
                name: string;
                age?: number; // in years
                /* Where they
                 * live */
                address: string, /* on one line */
                /** From JSDoc */
                email: string; // not used
                // @type integer
                height: number;

                // Not right before the property

                plain: string;
                // eslint-disable-next-line
                ignored: string;
                // ------
                // old: string;
                separated: string;
                url: "http://example.com"
            }

            type Id = string; // Identifies a person
        `);

        const { Person, Id } = schema.definitions;
        expect(Person.description).toBe("Someone we know,\nor used to know.");
        expect(Id.description).toBe("Identifies a person");
        const descriptions = Object.keys(Person.properties).map((name) => [
            name,
            Person.properties[name].description,
        ]);
        expect(descriptions).toEqual([
            ["name", "The full name"],
            ["age", "in years"],
            ["address", "Where they\nlive"],
            ["email", "From JSDoc"],
            ["height", "@type integer"],
            ["plain", undefined],
            ["ignored", undefined],
            ["separated", undefined],
            ["url", undefined],
        ]);
        expect(Person.properties.height.type).toBe("number");
    });

    test("class property initializers become defaults", () => {
        const { schema } = schemaForSource(`
            export class Config {
                public name: string = "default-name";

                public count: number = 42;
            }
        `);

        const config = schema.definitions.Config;
        expect(config.properties.name.default).toBe("default-name");
        expect(config.properties.count.default).toBe(42);
    });

    test("string enums preserve their member names in the schema", () => {
        const { schema } = schemaForSource(`
            export enum TestEnum {
                Foo = "000",
                Bar = "001",
                Baz = "002",
            }
        `);

        expect(schema.definitions.TestEnum["qt-accessors"]).toEqual({
            "000": "Foo",
            "001": "Bar",
            "002": "Baz",
        });
    });

    test("string enum member names survive through TypeScript output", async () => {
        const output = await generateTypeScriptForSource(`
            export enum TestEnum {
                Foo = "000",
                Bar = "001",
                Baz = "002",
            }
        `);

        expect(output).toContain('Foo = "000"');
        expect(output).toContain('Bar = "001"');
        expect(output).toContain('Baz = "002"');
        expect(output).not.toMatch(/The00[0-2]/);
    });

    // The previously used fork of typescript-json-schema threw
    // "Unsupported type: bigint" here.
    test("bigint properties are converted to numbers", () => {
        const { schema } = schemaForSource(`
            export interface WithBigint {
                big: bigint;
            }
        `);

        expect(schema.definitions.WithBigint.properties.big.type).toBe(
            "number",
        );
    });

    // https://github.com/glideapps/quicktype/issues/2935
    test("Date properties become date-time strings", () => {
        const { schema } = schemaForSource(`
            export interface User {
                id: number;
                createdAt: Date;
            }
        `);

        expect(schema.definitions.User.properties.createdAt).toMatchObject({
            type: "string",
            format: "date-time",
        });
    });

    // https://github.com/glideapps/quicktype/issues/1858
    test("Map properties become map schemas", () => {
        const { schema } = schemaForSource(`
            export interface Env {
                flags: Map<string, boolean>;
                services: Map<string, Service>;
                nested: ReadonlyMap<string, Map<string, number>>;
            }

            export interface Service {
                url: string;
            }
        `);

        const properties = schema.definitions.Env.properties;
        expect(properties.flags).toMatchObject({
            type: "object",
            additionalProperties: { type: "boolean" },
        });
        expect(properties.services.additionalProperties.$ref).toBe(
            "#/definitions/Service",
        );
        expect(properties.nested.additionalProperties).toMatchObject({
            type: "object",
            additionalProperties: { type: "number" },
        });
    });

    test("a user-defined Map type is not treated as the built-in Map", () => {
        const { schema } = schemaForSource(`
            export interface Map {
                width: number;
            }

            export interface Atlas {
                map: Map;
            }
        `);

        expect(schema.definitions.Map.properties.width.type).toBe("number");
    });

    test("unsupported built-in types are reported with a helpful message", () => {
        expect(() =>
            schemaForSource(`
                export interface Bag {
                    tags: Set<string>;
                }
            `),
        ).toThrow(/does not support 'Set<string>'/);
    });

    test("compiler errors are reported as quicktype errors", () => {
        expect(() =>
            schemaForSource(`
                export interface Broken {
                    name: DoesNotExist;
                }
            `),
        ).toThrow(/TypeScript error/);
    });

    test("utility types keep the names of the types they contain", () => {
        const { schema } = schemaForSource(`
            interface User { id: number; name: string; email?: string }
            export interface Result {
                partial: Partial<User>;
                picked: Pick<User, "id" | "email">;
                omitted: Omit<User, "id">;
                byName: Record<string, User>;
                nonNull: NonNullable<User | null>;
            }
        `);

        const { byName, nonNull, omitted, partial, picked } =
            schema.definitions.Result.properties;
        expect(partial.required).toEqual([]);
        expect(picked.required).toEqual(["id"]);
        expect(Object.keys(omitted.properties)).toEqual(["name", "email"]);
        const user = { $ref: "#/definitions/User" };
        expect(byName.additionalProperties).toEqual(user);
        expect(nonNull).toEqual(user);
    });

    test("generic types are instantiated", () => {
        const { schema } = schemaForSource(`
            interface Page<T> { items: T[]; next?: Page<T> }
            interface User { name: string }
            export interface Result { users: Page<User> }
            export type Numbers = Page<number>;
        `);

        const { Numbers, PageUser, Result } = schema.definitions;
        expect(Result.properties.users.$ref).toBe("#/definitions/PageUser");
        expect(PageUser.properties.items.items.$ref).toBe("#/definitions/User");
        expect(PageUser.properties.next.$ref).toBe("#/definitions/PageUser");
        expect(Numbers.properties.items.items).toEqual({ type: "number" });
    });

    test("intersections keep inherited properties", () => {
        const { schema } = schemaForSource(`
            interface Base { a: string }
            interface Derived extends Base { b: number }
            export type Result = Derived & { c: boolean };
        `);

        expect(schema.definitions.Result.required).toEqual(["a", "b", "c"]);
    });

    // https://github.com/glideapps/quicktype/issues/879
    test("type aliases are not duplicated", () => {
        const { schema } = schemaForSource(`
            type Tokens = { access: string };
            export class User { tokens?: Tokens }
        `);

        expect(schema.definitions.User.properties.tokens).toEqual({
            $ref: "#/definitions/Tokens",
        });
    });

    test("types are computed with keyof, typeof, and mapped types", () => {
        const { schema } = schemaForSource(`
            const colors = { red: 1, blue: 2 } as const;
            const sizes = ["small", "large"] as const;
            export interface Result {
                color: keyof typeof colors;
                size: (typeof sizes)[number];
                flags: { [K in "a" | "b" as \`is\${Uppercase<K>}\`]?: boolean };
            }
        `);

        const { color, flags, size } = schema.definitions.Result.properties;
        expect(color.enum).toEqual(["red", "blue"]);
        expect(size.enum).toEqual(["small", "large"]);
        expect(Object.keys(flags.properties)).toEqual(["isA", "isB"]);
        expect(flags.required).toEqual([]);
    });

    test("types that contain themselves through utility types end", () => {
        const { schema } = schemaForSource(`
            export interface Person { friends: Partial<Person>[] }
        `);

        const partial = { $ref: "#/definitions/PartialPerson" };
        expect(
            schema.definitions.PartialPerson.properties.friends.items,
        ).toEqual(partial);
    });

    test("code that doesn't declare types is ignored", () => {
        const { schema } = schemaForSource(`
            import React from "react";
            const pattern = /['"{]/g, text = \`\${ { a: "}" }.a }\`;
            export const f = (x: string) => { return { x } }
            if (text < "3") { f(text) } else { f("}") }
            interface Result { a: string }
            export default function App() { return 1 }
        `);

        expect(Object.keys(schema.definitions)).toEqual(["Result"]);
    });

    test("imports are followed", () => {
        fs.writeFileSync(
            path.join(temporaryDirectory, "types.ts"),
            `export interface User { role: Role }
             enum Role { Admin = "admin" }
             interface Unused { a: string }`,
        );
        fs.writeFileSync(
            path.join(temporaryDirectory, "index.ts"),
            'export { User as Person } from "./types.js";',
        );
        const { schema } = schemaForSource(`
            import type { Person } from ".";
            export interface Result { person: Person }
        `);

        expect(Object.keys(schema.definitions).sort()).toEqual([
            "Result",
            "Role",
            "User",
        ]);
    });

    test.each([
        [
            "interface A { b: Missing }",
            /Cannot find name 'Missing' \(.*:1:18\)/,
        ],
        ["interface A { b: string", /but found the end/],
        ["interfce A { b: string }", /Expected a type declaration/],
        ['{ "a": 1 }', /Expected a type declaration/],
        ["const a = 1;", /There are no types to convert/],
        [
            "type If<T> = T extends string ? 1 : 2; type A = If<string>;",
            /does not support conditional types/,
        ],
        ['import { B } from "./b"; type A = B;', /Cannot find module '.\/b'/],
        ["type A = A | string;", /refers to itself/],
        [
            "interface A<T> { a: A<A<T>> } type B = A<string>;",
            /ever larger type arguments/,
        ],
    ])("%s is an error", (source, message) => {
        expect(() => schemaForSource(source)).toThrow(message);
    });
});
