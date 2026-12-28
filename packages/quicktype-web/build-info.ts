import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO_URL = "https://github.com/glideapps/quicktype.git";

export interface BuildInfo {
	/// The latest release this build contains, e.g. "26.1.1".
	version?: string;
	/// How many commits the build is ahead of that release.
	commitsSinceRelease: number;
	commit?: string;
}

function git(...args: string[]): string {
	return execFileSync("git", args, {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
		timeout: 60_000,
	}).trim();
}

function describeCommit(commit: string, ...gitOptions: string[]): string {
	return git(
		...gitOptions,
		"describe",
		"--tags",
		"--long",
		"--match=v[0-9]*",
		commit,
	);
}

/// Parses `git describe --long` output, e.g. "v26.1.1-5-g3ee3e03".
export function parseDescription(
	description: string,
): Pick<BuildInfo, "version" | "commitsSinceRelease"> {
	const match = /^v(.+)-(\d+)-g[0-9a-f]+$/.exec(description);
	if (match === null) {
		throw new Error(`Unexpected git description: ${description}`);
	}
	return { version: match[1], commitsSinceRelease: Number(match[2]) };
}

/// Vercel checks out a shallow clone without tags, so get the history (without
/// any files) from GitHub.
function describeFromGitHub(commit: string): string {
	const dir = mkdtempSync(join(tmpdir(), "quicktype-history-"));
	try {
		git("clone", "--quiet", "--bare", "--filter=tree:0", REPO_URL, dir);
		return describeCommit(commit, "-C", dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/// Release tags are the only source of the version, because the versions in
/// the repository's package.json files are intentionally stale. A failure
/// leaves the version out instead of failing the build.
export function getBuildInfo(): BuildInfo {
	let commit: string | undefined;
	try {
		commit = process.env.VERCEL_GIT_COMMIT_SHA || git("rev-parse", "HEAD");
		const description = process.env.VERCEL
			? describeFromGitHub(commit)
			: describeCommit(commit);
		return { ...parseDescription(description), commit };
	} catch (e) {
		console.warn(`Could not determine the quicktype version: ${e}`);
		return { commitsSinceRelease: 0, commit };
	}
}
