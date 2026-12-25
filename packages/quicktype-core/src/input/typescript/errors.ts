import { messageError } from "../../Messages.js";

import type { Location } from "./AST.js";

export function describePosition(
    source: string,
    position: number,
    fileName: string | undefined,
): string {
    const lines = source.slice(0, position).split("\n");
    const line = lines.length;
    const column = lines[line - 1].length + 1;
    return fileName === undefined
        ? `line ${line}, column ${column}`
        : `${fileName}:${line}:${column}`;
}

export function typeScriptError(message: string, location?: Location): never {
    if (location === undefined) {
        return messageError("TypeScriptCompilerError", { message });
    }

    const { module, position } = location;
    const where = describePosition(module.source, position, module.fileName);
    return messageError("TypeScriptCompilerError", {
        message: `${message} (${where})`,
    });
}
