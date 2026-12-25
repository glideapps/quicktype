import * as fs from "node:fs";
import * as path from "node:path";

const REMOTE_INPUTS =
    "https://raw.githubusercontent.com/quicktype/quicktype/master/test/inputs/";

/**
 * Some inputs, such as `ref-remote.schema`, refer to other inputs by their
 * GitHub URL. Answers those requests from the working tree, so that quicktype
 * still loads a URL but the tests neither depend on the network nor read the
 * version on `master`.
 */
export function serveInputsLocally(): void {
    const originalFetch = globalThis.fetch;
    // Fixtures change the working directory
    const inputs = path.resolve("test/inputs");
    globalThis.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : input.toString();
        if (!url.startsWith(REMOTE_INPUTS))
            return await originalFetch(input, init);

        const [name] = url.slice(REMOTE_INPUTS.length).split("#");
        return new Response(
            await fs.promises.readFile(path.join(inputs, name)),
        );
    };
}
