import { Dialog } from "../ui";

import * as analytics from "../analytics";

import "../styles/AboutDialog.css";

const REPO_URL = "https://github.com/glideapps/quicktype";

function Link({ href, children }: { href: string; children: React.ReactNode }) {
	return (
		<a
			href={href}
			target="_blank"
			rel="noopener noreferrer"
			onClick={() => analytics.sendEvent("About", "open link", href)}
		>
			{children}
		</a>
	);
}

/// The site deploys from master, so it's usually ahead of the latest release.
function Version() {
	const { version, commitsSinceRelease, commit } = __BUILD_INFO__;
	return (
		<dl className="about-version">
			{version ? (
				<>
					<dt>Version</dt>
					<dd>
						<Link href={`${REPO_URL}/releases/tag/v${version}`}>{version}</Link>
						{commitsSinceRelease > 0 ? (
							<>
								{" plus "}
								<Link href={`${REPO_URL}/compare/v${version}...${commit}`}>
									{commitsSinceRelease} unreleased{" "}
									{commitsSinceRelease === 1 ? "change" : "changes"}
								</Link>
							</>
						) : null}
					</dd>
				</>
			) : null}
			{commit ? (
				<>
					<dt>Commit</dt>
					<dd>
						<Link href={`${REPO_URL}/commit/${commit}`}>
							<code>{commit.slice(0, 7)}</code>
						</Link>
					</dd>
				</>
			) : null}
		</dl>
	);
}

export default function AboutDialog({
	open,
	onClose,
}: {
	open: boolean;
	onClose: () => void;
}) {
	return (
		<Dialog
			open={open}
			onClose={onClose}
			title="About quicktype"
			className="about"
		>
			<p className="about-intro">
				quicktype generates types and converters from JSON, JSON Schema,
				and TypeScript. It's free and open source.
			</p>
			<Version />
			<footer className="about-footer">
				<Link href={`${REPO_URL}/releases`}>Release notes</Link>
				<Link href={`${REPO_URL}/issues/new`}>Report an issue</Link>
				<Link href="/privacy/">Privacy</Link>
				<Link href="/terms/">Terms</Link>
			</footer>
		</Dialog>
	);
}
