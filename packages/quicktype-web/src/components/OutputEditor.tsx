import * as React from "react";
import type { Store } from "redux";
import type { LanguageName } from "quicktype-core";
import { Intent, type ToastProps } from "../ui";
import classNames from "classnames";

import Toaster from "./Toaster";
import OutputActionButton from "./OutputActionButton";
import * as analytics from "../analytics";
import { highlightOutput } from "../highlightOutput";
import { isNarrowScreen } from "../layout";
import { lockElementScroll } from "../scrollLock";
import * as storage from "../storage";
import * as signal from "../signals";

import "../styles/OutputEditor.css";
import type { SourceType } from "../quicktype";
import type { Region, ThreadView } from "../threads";
import { ThreadedCode } from "./ThreadedCode";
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
	threads?: ThreadView;
	/// Something else in the output starts at its first type
	documentKey: string;
	onPickThread(thread: number): void;
	onShowRegion(region: Region): void;
}

/// Leaves some lines above the type that we scroll to
const REVEAL_MARGIN = 63;
/// Farther than this, smooth scrolling takes too long
const MAX_SMOOTH_DISTANCE = 2000;

/// Reasons don't fit beside the code in less than this
const MIN_WIDTH_FOR_NOTES = 500;

interface OutputEditorState {
	/// Whether types show where they come from under their declarations
	isCompact: boolean;
}

class OutputEditor extends React.Component<
	OutputEditorProps,
	OutputEditorState
> {
	state: OutputEditorState = { isCompact: isNarrowScreen() };
	lastTweetToast?: string;
	scrollPane = React.createRef<HTMLDivElement>();
	/// The document that the scroll position is for
	scrolledDocument?: string;
	private resizeObserver?: ResizeObserver;
	private unlockScroll?: () => void;

	componentDidMount() {
		signal.subscribe("CopyOutput", () => this.copyOutput());

		const pane = this.scrollPane.current;
		if (pane !== null) {
			this.resizeObserver = new ResizeObserver(() => {
				// A hidden pane has no width
				if (pane.clientWidth === 0) return;
				this.setState({
					isCompact: isNarrowScreen() || pane.clientWidth < MIN_WIDTH_FOR_NOTES,
				});
			});
			this.resizeObserver.observe(pane);
			this.unlockScroll = lockElementScroll(pane);
		}
	}

	componentWillUnmount() {
		this.resizeObserver?.disconnect();
		this.unlockScroll?.();
	}

	componentDidUpdate() {
		const { threads, rendering, source, documentKey } = this.props;
		if (rendering || !source || this.scrolledDocument === documentKey) {
			return;
		}
		// The output can be hidden, which leaves it without a size
		const pane = this.scrollPane.current;
		if (pane === null || pane.clientHeight === 0) {
			return;
		}
		this.scrolledDocument = documentKey;
		if (threads === undefined || threads.isPicked) {
			return;
		}
		// Some languages start with so much else that no type shows
		const first = pane.querySelector("[data-thread]");
		const top = first === null ? 0 : this.offsetOf(pane, first);
		pane.scrollTop = top > pane.clientHeight / 2 ? top - REVEAL_MARGIN : 0;
	}

	/// Whether there is no room for reasons beside the code
	get isCompact(): boolean {
		return this.state.isCompact;
	}

	private offsetOf(pane: Element, element: Element): number {
		return (
			element.getBoundingClientRect().top -
			pane.getBoundingClientRect().top +
			pane.scrollTop
		);
	}

	/// Scrolls to the declaration of a type unless it shows already. A compact
	/// output shows where the type comes from above it, so that goes to the top.
	revealThread(thread: number) {
		const pane = this.scrollPane.current;
		const detail = this.isCompact
			? pane?.querySelector(`[data-thread-detail="${thread}"]`)
			: null;
		const code = detail ?? pane?.querySelector(`[data-thread="${thread}"]`);
		if (!pane || !code) {
			return;
		}
		const top = this.offsetOf(pane, code);
		const visible = top - pane.scrollTop;
		if (
			!this.isCompact &&
			visible >= 0 &&
			visible < pane.clientHeight - REVEAL_MARGIN
		) {
			return;
		}
		const calm =
			Math.abs(visible) > MAX_SMOOTH_DISTANCE ||
			window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		pane.scrollTo({
			top: detail ? top : top - REVEAL_MARGIN,
			behavior: calm ? "auto" : "smooth",
		});
	}

	private onCopy = () => {
		const copiedCode =
			window.getSelection()?.toString() || this.props.source || "";
		this.trackCopy(copiedCode);
		this.showCopyConfirmationToast(copiedCode);
	};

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
				<div
					className={classNames("output-scroll", {
						compact: this.state.isCompact,
					})}
					ref={this.scrollPane}
				>
					{hasSource && this.props.threads !== undefined ? (
						<ThreadedCode
							source={source}
							language={this.props.language}
							view={this.props.threads}
							onPick={this.props.onPickThread}
							onShowRegion={this.props.onShowRegion}
							onCopy={this.onCopy}
						/>
					) : hasSource ? (
						<pre
							id="output"
							className="output-code hljs"
							spellCheck={false}
							onCopy={this.onCopy}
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
