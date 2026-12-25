#!/usr/bin/env node
// Prints `library=true` or `library=false`, for `$GITHUB_OUTPUT`: whether the
// changes between two commits can affect anything but the hosted apps and the
// documentation, so that CI can skip the library jobs when they can't.
//
// Usage: node script/library-changed.mjs <base> <head>
//
// It runs before `npm ci`, so it must not import any packages. When in doubt it
// prints `library=true`.

import { execFileSync } from "node:child_process";

const HOSTED_APPS = ["packages/quicktype-mcp", "packages/quicktype-web"];
const LOCKFILE = "package-lock.json";

function git(...args) {
    return execFileSync("git", args, {
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
    });
}

function isHostedApp(path) {
    return HOSTED_APPS.some(
        (app) => path === app || path.startsWith(`${app}/`),
    );
}

function isDocumentation(path) {
    return path.endsWith(".md") && !path.startsWith("test/");
}

/** Finds the lockfile entry that Node would load for `name` from `from`. */
function resolve(packages, from, name) {
    let directory = from;
    while (true) {
        const prefix = directory === "" ? "" : `${directory}/`;
        const candidate = `${prefix}node_modules/${name}`;
        if (Object.hasOwn(packages, candidate)) return candidate;
        if (directory === "") return undefined;
        directory = directory.slice(0, Math.max(0, directory.lastIndexOf("/")));
    }
}

/**
 * The part of the lockfile that the library jobs install: everything reachable
 * from the root package and the workspaces other than the hosted apps.
 */
function libraryLock(commit) {
    const { packages, ...rest } = JSON.parse(
        git("show", `${commit}:${LOCKFILE}`),
    );
    const isWorkspace = (path) => !/(^|\/)node_modules\//.test(path);
    const queue = Object.keys(packages).filter(
        (path) => isWorkspace(path) && !isHostedApp(path),
    );
    const reached = new Map();
    while (queue.length > 0) {
        const path = queue.pop();
        if (reached.has(path)) continue;
        const entry = packages[path];
        reached.set(path, entry);
        if (entry.link) {
            queue.push(entry.resolved);
            continue;
        }
        for (const name of Object.keys({
            ...entry.dependencies,
            ...entry.devDependencies,
            ...entry.optionalDependencies,
            ...entry.peerDependencies,
        })) {
            const dependency = resolve(packages, path, name);
            if (dependency !== undefined) queue.push(dependency);
        }
    }
    const entries = [...reached].sort(([a], [b]) => (a < b ? -1 : 1));
    return JSON.stringify([rest, entries]);
}

function libraryChanged(base, head) {
    const files = git("diff", "--name-only", "--no-renames", "-z", base, head)
        .split("\0")
        .filter((path) => path !== "");
    if (files.length === 0) return true;

    const others = files.filter(
        (path) => !isHostedApp(path) && !isDocumentation(path),
    );
    if (others.some((path) => path !== LOCKFILE)) return true;
    return others.length > 0 && libraryLock(base) !== libraryLock(head);
}

const [baseCommit, headCommit] = process.argv.slice(2);
let library = true;
try {
    library = libraryChanged(baseCommit, headCommit);
} catch (error) {
    console.error(`Assuming that the library changed: ${error}`);
}
console.log(`library=${library}`);
