import {
    // biome-ignore lint/suspicious/noShadowRestrictedNames: collection-utils exports this name
    hasOwnProperty,
} from "collection-utils";
import URI from "urijs";

import { messageError } from "../../Messages.js";
import { type StringMap, isStringMap } from "../../support/Support.js";
import { fixWindowsPath } from "../../support/WindowsPaths.js";
import type { JSONSchemaStore } from "../JSONSchemaStore.js";

export function openAPIError(message: string): never {
    return messageError("OpenAPIError", { message });
}

/** The version of OpenAPI that a document says it's using. */
export function versionOf(root: unknown): string | undefined {
    if (!isStringMap(root)) return undefined;
    const version = root.openapi ?? root.swagger;
    return version === undefined || version === null
        ? undefined
        : String(version);
}

export interface Document {
    /** `undefined` if we only have the text of the document. */
    readonly address: string | undefined;
    readonly root: unknown;
}

/** A value in a document. The path is a parsed JSON pointer. */
export interface Node {
    readonly document: Document;
    readonly path: readonly string[];
    readonly value: unknown;
}

export function objectIn(node: Node | undefined): StringMap {
    return isStringMap(node?.value) ? node.value : {};
}

/** The `$ref` in a value, if it has one. */
export function refIn(value: unknown): string | undefined {
    return isStringMap(value) && typeof value.$ref === "string"
        ? value.$ref
        : undefined;
}

/** Returns `undefined` if there is no such value. */
export function child(node: Node, key: string): Node | undefined {
    const { document, path, value } = node;
    if (typeof value !== "object" || value === null) return undefined;
    if (!hasOwnProperty(value, key)) return undefined;
    return {
        document,
        path: [...path, key],
        value: (value as StringMap)[key],
    };
}

export function children(node: Node | undefined): Array<[string, Node]> {
    if (node === undefined) return [];
    return Object.keys(objectIn(node)).map((key) => [
        key,
        child(node, key) as Node,
    ]);
}

export function nodeKey({ document, path }: Node): string {
    return JSON.stringify([document.address, ...path]);
}

function parsePointer(fragment: string, ref: string): string[] {
    if (fragment === "" || fragment === "/") return [];
    if (!fragment.startsWith("/")) {
        return openAPIError(
            `"${ref}" is not supported, because it doesn't refer to a path in the document`,
        );
    }

    let decoded = fragment;
    try {
        decoded = decodeURIComponent(fragment);
    } catch {
        // It's not URL-encoded.
    }

    return decoded
        .slice(1)
        .split("/")
        .map((key) => key.replace(/~1/g, "/").replace(/~0/g, "~"));
}

function resolveAddress(address: string, base: string | undefined): string {
    const uri = new URI(fixWindowsPath(address));
    const resolved =
        base === undefined || uri.is("absolute")
            ? uri
            : uri.absoluteTo(fixWindowsPath(base));
    return URI.decode(resolved.normalize().toString());
}

/** The documents that make up an API description, which can be in many files. */
export class Documents {
    private readonly _documents = new Map<string, Document>();

    public constructor(private readonly _store: JSONSchemaStore | undefined) {}

    public add(root: unknown, address: string | undefined): Document {
        const document: Document = { root, address };
        if (address !== undefined) {
            this._documents.set(resolveAddress(address, undefined), document);
        }

        return document;
    }

    private async fetch(ref: string, from: Document): Promise<Document> {
        const [file] = ref.split("#", 1);
        if (file === "") return from;

        const address = resolveAddress(file, from.address);
        const existing = this._documents.get(address);
        if (existing !== undefined) return existing;

        const root = await this._store?.get(address, false);
        if (root === undefined) {
            return openAPIError(
                `Cannot read "${file}", which the document refers to`,
            );
        }

        return this.add(root, address);
    }

    /** Find what a `$ref` in the document refers to. */
    public async resolve(ref: string, from: Document): Promise<Node> {
        const document = await this.fetch(ref, from);
        const hash = ref.indexOf("#");
        const fragment = hash === -1 ? "" : ref.slice(hash + 1);

        let node: Node = { document, path: [], value: document.root };
        for (const key of parsePointer(fragment, ref)) {
            const next =
                child(node, key) ?? child(await this.follow(node), key);
            if (next === undefined) {
                return openAPIError(`Cannot find "${ref}"`);
            }

            node = next;
        }

        return node;
    }

    /** If the node is a reference, get what it refers to, however indirect. */
    public async follow(node: Node): Promise<Node> {
        const seen = new Set<string>();
        for (;;) {
            const ref = refIn(node.value);
            if (ref === undefined) return node;

            const key = nodeKey(node);
            if (seen.has(key)) {
                return openAPIError(`"${ref}" refers to itself`);
            }

            seen.add(key);
            node = await this.resolve(ref, node.document);
        }
    }
}
