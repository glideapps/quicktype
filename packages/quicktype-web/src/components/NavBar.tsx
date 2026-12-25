import "../styles/NavBar.css";

import { useState } from "react";
import { connect } from "react-redux";

import { languageNamed, type LanguageName } from "quicktype-core";

import { Button, Select } from "../ui";

import * as analytics from "../analytics";
import type { RootState } from "../types";
import { setLanguage, setLayout, setSourceState } from "../actions";
import { tints } from "../iconColors";
import { languageOptions } from "../languageOptions";
import { sourceTypeIcon } from "../menuIcons";
import { type SourceType, sourceTypes } from "../quicktype";
import { samplesForSourceType } from "../samples";
import * as selector from "../selectors";
import { composeTweet } from "../twitter";
import { defined } from "../util";
import OutputActionButton from "./OutputActionButton";
import AboutDialog from "./AboutDialog";
import ConnectAgentDialog from "./ConnectAgentDialog";

enum Hyperlink {
	GitHub = "https://github.com/quicktype/quicktype",
	VSCodeExtension = "https://marketplace.visualstudio.com/items?itemName=quicktype.quicktype",
	VSExtension = "https://marketplace.visualstudio.com/items?itemName=typeguard.quicktype-vs",
	XCodeExtension = "https://itunes.apple.com/us/app/paste-json-as-code-quicktype/id1330801220?mt=12",
	Twitter = "https://twitter.com/quicktypeio",
	Blog = "https://quicktype.io/blog",
	Home = "https://quicktype.io",
	FAQ = "https://github.com/quicktype/quicktype/blob/master/FAQ.md",
	GitHubNewIssue = "https://github.com/quicktype/quicktype/issues/new",
	CLI = "https://github.com/quicktype/quicktype#installation",
}

function sendEvent(action: string, label?: string) {
	analytics.sendEvent("NavBar", action, label);
}

function openLink(link: Hyperlink, target: "blank" | "self" = "blank") {
	sendEvent("open link", link);
	window.open(link, "_" + target);
}

type OptionsToggleProps = {
	displayOptions: boolean;
	setDisplayOptions(displayOptions: boolean): void;
};

const OptionsToggle = ({
	displayOptions,
	setDisplayOptions,
}: OptionsToggleProps) => (
	<Button
		minimal={true}
		icon="sliders"
		iconColor={tints.pink}
		aria-label="Options"
		title="Options"
		tabIndex={0}
		aria-pressed={displayOptions}
		className={displayOptions ? "nav-icon nav-active" : "nav-icon"}
		onClick={() => {
			sendEvent(`options`, !displayOptions ? "on" : "off");
			setDisplayOptions(!displayOptions);
		}}
	/>
);

const ConnectedOptionsToggle = connect(
	(state: RootState) => ({
		displayOptions: selector.displayOptions(state),
	}),
	(dispatch) => ({
		setDisplayOptions(displayOptions: boolean) {
			dispatch(setLayout({ displayOptions }));
		},
	}),
)(OptionsToggle);

const sourceTypeOptions = sourceTypes.map((t) => ({
	value: t,
	label: t,
	icon: sourceTypeIcon(t),
}));

type ConversionPickerProps = {
	sourceType: SourceType;
	language: LanguageName;
	numberOfOutputFiles: number;
	setSourceType(sourceType: SourceType): void;
	setLanguage(language: LanguageName): void;
};

/// "JSON to Swift" — the two dropdowns that define the conversion, with the
/// copy/download action right after them.
const ConversionPicker = ({
	sourceType,
	language,
	numberOfOutputFiles,
	setSourceType,
	setLanguage,
}: ConversionPickerProps) => (
	<div className="nav-conversion">
		<Select
			ghost={true}
			aria-label="Source type"
			value={sourceType}
			onValueChange={(value) => setSourceType(value as SourceType)}
			options={sourceTypeOptions}
		/>
		<span className="nav-conversion-to">to</span>
		<Select
			ghost={true}
			aria-label="Language"
			value={language}
			onValueChange={(value) => setLanguage(value as LanguageName)}
			options={languageOptions}
		/>
		<OutputActionButton
			numberOfOutputFiles={numberOfOutputFiles}
			minimal={true}
		/>
	</div>
);

const ConnectedConversionPicker = connect(
	(state: RootState) => ({
		sourceType: selector.sourceType(state),
		language: selector.language(state),
	}),
	(dispatch) => ({
		setSourceType(sourceType: SourceType) {
			// Switching type loads that type's first sample; SourcePad picks
			// this up (empty sources) and loads the sample into the editor.
			const sample = defined(samplesForSourceType(sourceType))[0];
			dispatch(setSourceState({ sample, sources: [], sourceType }));
			sendEvent("select source type", sourceType);
		},
		setLanguage(name: LanguageName) {
			const language = defined(languageNamed(name));
			dispatch(setLanguage(language.name));
			sendEvent("select language", language.name);
			analytics.sendUserLanguage(language);
		},
	}),
)(ConversionPicker);

type NavBarProps = {
	language: string;
	output: string | undefined;
	numberOfOutputFiles: number;
};

const NavBar = ({ language, output, numberOfOutputFiles }: NavBarProps) => {
	const [connectOpen, setConnectOpen] = useState(false);
	const [aboutOpen, setAboutOpen] = useState(false);

	return (
		<nav className="nav">
			<div className="nav-left">
				<a
					className="nav-logo"
					href="https://quicktype.io"
					aria-label="quicktype"
					onClick={(e) => {
						e.preventDefault();
						openLink(Hyperlink.Home, "self");
					}}
				/>
			</div>
			<ConnectedConversionPicker numberOfOutputFiles={numberOfOutputFiles} />
			{embedded ? null : (
				<div className="nav-right">
					<Button
						icon="plug"
						iconColor={tints.violet}
						minimal={true}
						className="no-mobile nav-connect"
						title="Connect your agent"
						onClick={() => {
							sendEvent("connect agent", "open");
							setConnectOpen(true);
						}}
					>
						Agents
					</Button>
					<ConnectAgentDialog
						open={connectOpen}
						onClose={() => setConnectOpen(false)}
					/>
					<Button
						icon="share"
						iconColor={tints.orange}
						minimal={true}
						className="no-mobile nav-icon"
						aria-label="Share"
						title="Share"
						onClick={() => {
							composeTweet(output || "", language, "https://app.quicktype.io");
						}}
					/>
					<Button
						icon="github"
						minimal={true}
						className="nav-icon"
						aria-label="GitHub"
						title="GitHub"
						onClick={() => openLink(Hyperlink.GitHub, "blank")}
					/>
					<Button
						icon="info-sign"
						iconColor={tints.amber}
						minimal={true}
						className="nav-icon"
						aria-label="About"
						title="About"
						onClick={() => {
							sendEvent("about", "open");
							setAboutOpen(true);
						}}
					/>
					<AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} />
					<ConnectedOptionsToggle />
				</div>
			)}
		</nav>
	);
};

export default NavBar;
