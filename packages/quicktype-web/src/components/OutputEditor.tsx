import * as React from "react";
import type { Store } from "redux";
import type { LanguageName } from "quicktype-core";
import { Intent, type ToastProps } from "../ui";
import classNames from "classnames";

import Toaster from "./Toaster";
import OutputActionButton from "./OutputActionButton";
import * as analytics from "../analytics";
import { highlightOutput } from "../highlightOutput";
import { lockElementScroll } from "../scrollLock";
import * as storage from "../storage";
import * as signal from "../signals";

import "../styles/OutputEditor.css";
import type { SourceType } from "../quicktype";
import type { LanguageOptions, RootState } from "../types";

interface OutputEditorProps {
	store: Store<RootState>;
	source?: string;
	error?: string;
	jsonSizeBytes: number;
	sourceType: SourceType;
	language: LanguageName;
	languageOptions: LanguageOptions;
	rendering: boolean;
	numberOfOutputFiles: number;
}

class OutputEditor extends React.Component<OutputEditorProps> {
	lastTweetToast?: string;
	private scrollRef = React.createRef<HTMLDivElement>();
	private unlockScroll?: () => void;

	componentDidMount() {
		signal.subscribe("CopyOutput", () => this.copyOutput());
		if (this.scrollRef.current) {
			this.unlockScroll = lockElementScroll(this.scrollRef.current);
		}
	}

	componentWillUnmount() {
		this.unlockScroll?.();
	}

	get tweetOffered(): boolean {
		return storage.load("tweet offered", false, true) as boolean;
	}

	set tweetOffered(dismissed: boolean) {
		storage.save("tweet offered", dismissed);
	}

	render() {
		const source = this.props.source ?? "";
		const hasSource = source.length > 0;

		return (
			<div
				className={classNames("output", {
					blank: this.props.rendering && hasSource,
					empty: !hasSource,
				})}
			>
				<div className="output-scroll" ref={this.scrollRef}>
					{hasSource ? (
						<pre
							id="output"
							className="output-code hljs"
							spellCheck={false}
							onCopy={() => {
								const copiedCode =
									window.getSelection()?.toString() || source;
								this.trackCopy(copiedCode);
								this.showCopyConfirmationToast(copiedCode);
							}}
							dangerouslySetInnerHTML={{
								__html: highlightOutput(source, this.props.language),
							}}
						/>
					) : (
						<div
							id="output"
							className={classNames("output-code output-placeholder", {
								"output-error": Boolean(this.props.error),
							})}
						>
							{this.props.error
								? this.props.error
								: this.props.rendering
									? "Generating types…"
									: "Couldn't generate types. Change the input or language and try again."}
						</div>
					)}
				</div>
				{hasSource && !embedded ? (
					<div className="output-overlay">
						<OutputActionButton
							numberOfOutputFiles={this.props.numberOfOutputFiles}
						/>
					</div>
				) : null}
			</div>
		);
	}

	private trackCopy(copiedCode: string) {
		analytics.sendOutputCopied({
			language: this.props.language,
			inputMode: this.props.sourceType,
			jsonSizeBytes: this.props.jsonSizeBytes,
			generatedCode: this.props.source || "",
			copiedCode,
			languageOptions: this.props.languageOptions,
		});
	}

	private showCopyConfirmationToast(source?: string) {
		const theSource = source || this.props.source || "";
		const lines = theSource.split("\n").length;
		Toaster.show({
			message: `Copied ${lines} lines of ${this.props.language}`,
			intent: Intent.SUCCESS,
			icon: "tick",
			timeout: 3500,
		});
	}

	private copyOutput = async () => {
		const text = this.props.source || "";
		if (!text) {
			Toaster.show({
				message: "Nothing to copy yet — wait for types to generate.",
				intent: Intent.DANGER,
				icon: "error",
			});
			return;
		}
		try {
			await navigator.clipboard.writeText(text);
			this.trackCopy(text);
			this.showCopyConfirmationToast(text);
		} catch {
			try {
				const range = window.document.createRange();
				const node = window.document.getElementById("output");
				if (node === null) {
					throw new Error("output node missing");
				}
				range.selectNodeContents(node);
				const selection = window.getSelection();
				selection?.removeAllRanges();
				selection?.addRange(range);
				const success = window.document.execCommand("copy");
				selection?.removeAllRanges();
				if (!success) {
					throw new Error("execCommand copy failed");
				}
				this.showCopyConfirmationToast(text);
			} catch {
				const props: ToastProps = {
					message: `Couldn't copy ${this.props.language}, please select and copy manually.`,
					intent: Intent.DANGER,
					icon: "error",
				};
				Toaster.show(props);
			}
		}
	};
}

export default OutputEditor;
