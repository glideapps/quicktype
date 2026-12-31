import { iterableSome } from "collection-utils";

import { parseJSON } from "../support/ParseJSON.js";

import type { JSONSourceData } from "./Inputs.js";
import type { JSONSchema } from "./JSONSchemaStore.js";

function isValidJSON(s: string): boolean {
    try {
        JSON.parse(s);
        return true;
    } catch {
        return false;
    }
}

interface RequestSource {
    folders: string[];
    source: JSONSourceData<string>;
}

function qualifiedName(
    { folders, source }: RequestSource,
    numFolders: number,
): string {
    const start = Math.max(0, folders.length - numFolders);
    return [...folders.slice(start), source.name].join(" - ");
}

/**
 * Requests in different folders can have the same name, such as `List`. Put as
 * many folder names in front as it takes to tell them apart, because samples
 * with the same name become one type.
 */
function qualifySourceNames(
    requests: RequestSource[],
): Array<JSONSourceData<string>> {
    const pathsByName = new Map<string, Map<string, RequestSource>>();
    for (const request of requests) {
        const paths = pathsByName.get(request.source.name) ?? new Map();
        paths.set(JSON.stringify(request.folders), request);
        pathsByName.set(request.source.name, paths);
    }

    return requests.map((request) => {
        const { folders, source } = request;
        const rivals = new Map(pathsByName.get(source.name));
        rivals.delete(JSON.stringify(folders));

        let numFolders = 0;
        let name = source.name;
        while (
            numFolders < folders.length &&
            iterableSome(
                rivals.values(),
                (rival) => qualifiedName(rival, numFolders) === name,
            )
        ) {
            numFolders++;
            name = qualifiedName(request, numFolders);
        }

        return { ...source, name };
    });
}

export function sourcesFromPostmanCollection(
    collectionJSON: string,
    collectionJSONAddress?: string,
): { description: string | undefined; sources: Array<JSONSourceData<string>> } {
    const requests: RequestSource[] = [];
    const descriptions: string[] = [];

    function processCollection(
        c: JSONSchema | undefined,
        folders: string[],
    ): void {
        if (typeof c !== "object") {
            return;
        }

        if (Array.isArray(c.item)) {
            const itemFolders =
                typeof c.name === "string" ? [...folders, c.name] : folders;
            for (const item of c.item) {
                processCollection(item, itemFolders);
            }

            if (
                c.info &&
                typeof c.info === "object" &&
                "description" in c.info &&
                typeof c.info?.description === "string"
            ) {
                descriptions.push(c.info.description);
            }
        }

        if (typeof c.name === "string" && Array.isArray(c.response)) {
            const samples: string[] = [];
            for (const r of c.response) {
                if (
                    typeof r === "object" &&
                    typeof r.body === "string" &&
                    isValidJSON(r.body)
                ) {
                    samples.push(r.body);
                }
            }

            if (samples.length > 0) {
                const source: JSONSourceData<string> = {
                    name: c.name,
                    samples,
                };
                const sourceDescription = [c.name];

                if (c.request && typeof c.request === "object") {
                    const { method, url } = c.request as {
                        method: unknown;
                        url: object;
                    };
                    if (
                        method !== undefined &&
                        typeof url === "object" &&
                        "raw" in url &&
                        url.raw !== undefined
                    ) {
                        sourceDescription.push(`${method} ${url.raw}`);
                    }
                }

                if (
                    c.request &&
                    typeof c.request === "object" &&
                    "description" in c.request &&
                    typeof c.request.description === "string"
                ) {
                    sourceDescription.push(c.request.description);
                }

                source.description =
                    sourceDescription.length === 0
                        ? undefined
                        : sourceDescription.join("\n\n");
                requests.push({ folders, source });
            }
        }
    }

    processCollection(
        parseJSON(collectionJSON, "Postman collection", collectionJSONAddress),
        [],
    );

    const joinedDescription = descriptions.join("\n\n").trim();
    let description: string | undefined;
    if (joinedDescription !== "") {
        description = joinedDescription;
    }

    return { sources: qualifySourceNames(requests), description };
}
