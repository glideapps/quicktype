import * as YAML from "yaml";

import { parseForgivingJSON } from "../input/ForgivingJSON.js";
import type { JSONSchema } from "../input/JSONSchemaStore.js";
import { messageError } from "../Messages.js";

function parseForgivingJSONOrYAML(text: string): JSONSchema {
    let samples: unknown[];
    try {
        // YAML must come second: it takes `/* x */` in an object for a key.
        samples = parseForgivingJSON(text);
    } catch (jsonError) {
        try {
            return YAML.parse(text);
        } catch (yamlError) {
            throw /^\s*[{[/]/.test(text) ? jsonError : yamlError;
        }
    }

    if (samples.length === 1) return samples[0] as JSONSchema;
    throw new SyntaxError("Expected one JSON value, but there are several");
}

export function parseJSON(
    text: string,
    description: string,
    address = "<unknown>",
): JSONSchema | undefined {
    try {
        // https://gist.github.com/pbakondy/f5045eff725193dad9c7
        if (text.charCodeAt(0) === 0xfeff) {
            text = text.slice(1);
        }

        try {
            return JSON.parse(text);
        } catch {
            return parseForgivingJSONOrYAML(text);
        }
    } catch (e) {
        let message: string;

        if (e instanceof SyntaxError) {
            message = e.message;
        } else {
            message = `Unknown exception ${e}`;
        }

        return messageError("MiscJSONParseError", {
            description,
            address,
            message,
        });
    }
}
