import { Dialog } from "../ui";

import * as analytics from "../analytics";
import davidSiegel from "../images/david-siegel.jpg";
import markProbst from "../images/mark-probst.jpg";

import "../styles/AboutDialog.css";

const REPO_URL = "https://github.com/glideapps/quicktype";

const CREATORS = [
	{ name: "Mark Probst", avatar: markProbst, url: "https://github.com/schani" },
	{
		name: "David Siegel",
		avatar: davidSiegel,
		url: "https://github.com/dvdsgl",
	},
];

function Link({
	href,
	className,
	children,
}: {
	href: string;
	className?: string;
	children: React.ReactNode;
}) {
	return (
		<a
			className={className}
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
		<div className="about-version">
			{version ? (
				<Link
					className="about-release"
					href={`${REPO_URL}/releases/tag/v${version}`}
				>
					Version {version}
				</Link>
			) : null}
			<div className="about-build">
				{version && commitsSinceRelease > 0 ? (
					<>
						<Link href={`${REPO_URL}/compare/v${version}...${commit}`}>
							plus {commitsSinceRelease} unreleased{" "}
							{commitsSinceRelease === 1 ? "change" : "changes"}
						</Link>
						<span aria-hidden="true">·</span>
					</>
				) : null}
				{commit ? (
					<Link href={`${REPO_URL}/commit/${commit}`}>
						<code>{commit.slice(0, 7)}</code>
					</Link>
				) : null}
			</div>
		</div>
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
			title={
				<span className="about-logo" role="img" aria-label="About quicktype" />
			}
			className="about"
		>
			<Version />
			<p className="about-intro">
				Generate types and converters from JSON, JSON Schema, OpenAPI, and
				TypeScript. Free and open source.
			</p>
			<ul className="about-creators" aria-label="Created by">
				{CREATORS.map(({ name, avatar, url }) => (
					<li key={name}>
						<Link className="about-creator" href={url}>
							<img src={avatar} alt="" width={48} height={48} />
							<span className="about-creator-name">{name}</span>
							<span className="about-creator-role">Co-founder, Glide</span>
						</Link>
					</li>
				))}
			</ul>
			<footer className="about-footer">
				<Link href={REPO_URL}>GitHub</Link>
				<Link href={`${REPO_URL}/releases`}>Release notes</Link>
				<Link href={`${REPO_URL}/issues/new`}>Report an issue</Link>
				<Link href="/privacy/">Privacy</Link>
				<Link href="/terms/">Terms</Link>
			</footer>
		</Dialog>
	);
}
