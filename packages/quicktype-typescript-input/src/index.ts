import * as fs from "node:fs";
import * as path from "node:path";

import {
    type JSONSchemaSourceData,
    type TypeScriptSource,
    messageError,
    schemaForTypeScript,
} from "quicktype-core";

const sourceExtensions = [".ts", ".tsx", ".d.ts", ".mts", ".cts"];

function isFile(fileName: string): boolean {
    return fs.statSync(fileName, { throwIfNoEntry: false })?.isFile() ?? false;
}

function findSourceFile(basePath: string): string | undefined {
    // TypeScript lets you import `./file.ts` as `./file.js`.
    const withoutExtension = basePath.replace(/\.([cm]?)jsx?$/, "");
    const candidates = [
        ...(/\.[cm]?tsx?$/.test(basePath) ? [basePath] : []),
        ...sourceExtensions.map((extension) => basePath + extension),
        ...(withoutExtension === basePath
            ? []
            : [...sourceExtensions, ".d.mts", ".d.cts"].map(
                  (extension) => withoutExtension + extension,
              )),
        ...sourceExtensions.map((extension) =>
            path.join(basePath, `index${extension}`),
        ),
    ];
    return candidates.find(isFile);
}

/** Find the `types` in the `exports` of a `package.json`. */
function findExportedTypes(entry: unknown): string | undefined {
    if (typeof entry !== "object" || entry === null) return undefined;
    const conditions = entry as Record<string, unknown>;
    if (typeof conditions.types === "string") return conditions.types;
    for (const condition of ["types", "import", "require", "default"]) {
        const found = findExportedTypes(conditions[condition]);
        if (found !== undefined) return found;
    }

    return undefined;
}

function findPackageTypes(
    packageDirectory: string,
    subpath: string,
): string | undefined {
    const manifestPath = path.join(packageDirectory, "package.json");
    if (!isFile(manifestPath)) return undefined;

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const exportKey = subpath === "" ? "." : `./${subpath}`;
    const exported = findExportedTypes(
        manifest.exports?.[exportKey] ??
            (subpath === "" ? manifest.exports : undefined),
    );
    const types = [
        exported,
        subpath === "" ? (manifest.types ?? manifest.typings) : subpath,
        subpath === "" ? "index.d.ts" : undefined,
    ];
    for (const candidate of types) {
        if (typeof candidate !== "string") continue;
        const found = findSourceFile(path.join(packageDirectory, candidate));
        if (found !== undefined) return found;
    }

    return undefined;
}

function resolveModule(
    specifier: string,
    importingFileName: string,
): string | undefined {
    let directory = path.dirname(path.resolve(importingFileName));
    if (/^\.{0,2}(?:\/|$)/.test(specifier)) {
        return findSourceFile(path.resolve(directory, specifier));
    }

    const match = /^(@[^/]+\/[^/]+|[^/]+)(?:\/(.*))?$/.exec(specifier);
    if (match === null) return undefined;

    const [, packageName, subpath = ""] = match;
    // Types for `@scope/name` are in `@types/scope__name`.
    const typesName = packageName.replace(/^@/, "").replace("/", "__");
    for (;;) {
        for (const name of [packageName, `@types/${typesName}`]) {
            const found = findPackageTypes(
                path.join(directory, "node_modules", name),
                subpath,
            );
            if (found !== undefined) return found;
        }

        const parent = path.dirname(directory);
        if (parent === directory) return undefined;
        directory = parent;
    }
}

function readSource(fileName: string): TypeScriptSource {
    // Relative, because the file names are part of error messages.
    return {
        fileName: path.relative(process.cwd(), fileName),
        source: fs.readFileSync(fileName, "utf8"),
    };
}

/**
 * Convert the types in TypeScript files to a JSON Schema, following imports
 * to other files.
 */
export function schemaForTypeScriptSources(
    sourceFileNames: string[],
): JSONSchemaSourceData {
    const missing = sourceFileNames.find((fileName) => !isFile(fileName));
    if (missing !== undefined) {
        return messageError("TypeScriptCompilerError", {
            message: `File '${missing}' not found`,
        });
    }

    return schemaForTypeScript(
        sourceFileNames.map(readSource),
        (specifier, importingFileName) => {
            if (importingFileName === undefined) return undefined;
            const fileName = resolveModule(specifier, importingFileName);
            return fileName === undefined ? undefined : readSource(fileName);
        },
    );
}
