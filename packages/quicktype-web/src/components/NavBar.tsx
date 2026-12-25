import "../styles/NavBar.css";

import { useState } from "react";
import { connect } from "react-redux";

import { languageNamed, type LanguageName } from "quicktype-core";

import { Button, Select } from "../ui";

import * as analytics from "../analytics";
import type { RootState } from "../types";
import { setLanguage, setLayout, setSourceState } from "../actions";
import { languageOptions } from "../languageOptions";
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
	Blog = "http://blog.quicktype.io",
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
		tabIndex={0}
		aria-pressed={displayOptions}
		className={displayOptions ? "nav-active" : undefined}
		onClick={() => {
			sendEvent(`options`, !displayOptions ? "on" : "off");
			setDisplayOptions(!displayOptions);
		}}
	>
		Options
	</Button>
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

const sourceTypeOptions = sourceTypes.map((t) => ({ value: t, label: t }));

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
						icon="cloud"
						minimal={true}
						className="no-mobile nav-connect"
						onClick={() => {
							sendEvent("connect agent", "open");
							setConnectOpen(true);
						}}
					>
						Connect your agent
					</Button>
					<ConnectAgentDialog
						open={connectOpen}
						onClose={() => setConnectOpen(false)}
					/>
					<Button
						icon="chat"
						minimal={true}
						className="no-mobile"
						onClick={() => {
							composeTweet(output || "", language, "https://app.quicktype.io");
						}}
					>
						Share
					</Button>
					<Button
						icon="git-branch"
						minimal={true}
						onClick={() => openLink(Hyperlink.GitHub, "blank")}
					>
						GitHub
					</Button>
					<Button
						icon="info-sign"
						minimal={true}
						aria-label="About"
						onClick={() => {
							sendEvent("about", "open");
							setAboutOpen(true);
						}}
					>
						About
					</Button>
					<AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} />
					<ConnectedOptionsToggle />
				</div>
			)}
		</nav>
	);
};

export default NavBar;
