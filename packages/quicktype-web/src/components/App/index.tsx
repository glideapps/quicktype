import type { Ace } from "ace-builds";
import classNames from "classnames";
import download from "downloadjs";
import { hashCode } from "hashcode";
import JSZip from "jszip";
import _, { debounce } from "lodash";
import * as React from "react";
import type { Store } from "redux";

import { languageNamed, type Options } from "quicktype-core";

import { setLayout, setSourceState, setUserState } from "../../actions";
import * as analytics from "../../analytics";
import { generateFiles } from "../../generate";
import {
	type AsyncSerializedRenderResult,
	type Files,
	type Source,
	SourceType,
} from "../../quicktype";
import {
	findUnusedOptions,
	neverUsedOptions,
	UnusedOptionsContext,
} from "../../optionEffects";
import * as samples from "../../samples";
import * as signal from "../../signals";
import * as storage from "../../storage";
import {
	canTrace,
	isExplained,
	makeThreadView,
	type Region,
	sampleOfNode,
	type Thread,
	type ThreadView,
} from "../../threads";
import { sendTips } from "../../tips";
import type {
	RootState,
	SourcePadState,
	GenerateRequest,
} from "../../types";
import { defined } from "../../util";
import NavBar from "../NavBar";
import OptionsPad from "../OptionsPad";
import OutputEditor from "../OutputEditor";
import SourcePad from "../SourcePad";
import Toaster, { type ToastProps } from "../Toaster";
import SplitHandle from "../SplitHandle";
import ThreadRibbons, { RIBBONS_WIDTH } from "../ThreadRibbons";
import PaneSwitch, { type Pane } from "../PaneSwitch";
import { Intent, ProgressBar } from "../../ui";
import {
	isNarrowScreen,
	OPTIONS_AUTO_HIDE_MAX_WIDTH,
} from "../../layout";
import "./App.css";

import "ace-builds/src-noconflict/ext-searchbox";

// If the state store starts changing faster than this, we debounce rendering
// This keeps rendering instantaneous for atomic state changes (changing a checkbox)
// but throttles rendering if state is updating continuously (e.g. user is typing)
const minimumStoreUpdateInterval = 600;

interface AppState {
	output?: Files;
	rendering: boolean;
	generateError?: string;
	dragEntered: boolean;
	dragging: boolean;
	sidebarWidth: number;
	optionsWidth: number;
	resizing: boolean;
	/// Which pane is shown in the single-pane (narrow screen) layout.
	mobilePane: Pane;
	/// How the types in the output come from the input
	threads?: Thread[];
	/// The input that the threads were made for
	threadSources?: Source[];
	/// The name of the type whose thread the user picked
	pickedThread?: string;
	editor?: Ace.Editor;
	/// The options that wouldn't change the output
	unusedOptions: ReadonlySet<string>;
}

/// Remembers the result for the last arguments
function memoizeLast<A extends unknown[], R>(f: (...args: A) => R) {
	let last: { args: A; result: R } | undefined;
	return (...args: A): R => {
		if (!last?.args.every((arg, i) => arg === args[i])) {
			last = { args, result: f(...args) };
		}
		return last.result;
	};
}

interface AppProps {
	store: Store<RootState>;
}

// Time for clicks and typing between trying options
const OPTION_TRIAL_PAUSE = 30;
// Don't try options at all if the code takes this long to generate
const MAX_GENERATE_TIME_FOR_TRIALS = 1000;

const PROGRESS_TOAST_WAIT = 700;
const PROGRESS_TOAST_MIN_DURATION = 1200;

type PaneSpec = {
	storageKey: string;
	defaultWidth: number;
	minWidth: number;
};

const SIDEBAR_PANE: PaneSpec = {
	storageKey: "sidebar width",
	defaultWidth: 480,
	minWidth: 280,
};

const OPTIONS_PANE: PaneSpec = {
	storageKey: "options width",
	defaultWidth: 336,
	minWidth: 240,
};

// Keep at least this much room for the output pane when dragging.
const OUTPUT_MIN_WIDTH = 360;

function loadPaneWidth(pane: PaneSpec): number {
	const saved = storage.load<number>(pane.storageKey);
	if (typeof saved !== "number" || !Number.isFinite(saved)) {
		return pane.defaultWidth;
	}
	return Math.max(pane.minWidth, Math.round(saved));
}

function getValidFiles(ev: React.DragEvent<HTMLDivElement>): File[] {
	function isValidFile(name: string): boolean {
		return [".ts", ".json", ".schema", ".yaml", ".yml"].some((ext) =>
			name.toLowerCase().endsWith(ext),
		);
	}

	const { items, files } = ev.dataTransfer;
	if (items) {
		// Use DataTransferItemList interface to access the file(s)
		return _(items)
			.map((item) => item.getAsFile())
			.filter((f) => f !== null && isValidFile(f.name))
			.value() as File[];
	}

	if (files) {
		// Use DataTransfer interface to access the file(s)
		return _(files)
			.filter((f) => f !== null && isValidFile(f.name))
			.value();
	}

	return [];
}

function sendEvent(name: string, label?: string, value?: number) {
	analytics.sendEvent("App", name, label, value);
}

class App extends React.Component<AppProps, AppState> {
	progressToast?: { id: string; time: Date };
	progressToastTimer?: any;
	dragEnterCount: number;
	asyncRenderErrorToastKey?: string;
	/// Set after a paste on a phone so we flip to the output pane once the
	/// generated code is ready.
	switchToOutputWhenRendered = false;
	/// Whether the options panel was open when the window became too narrow.
	optionsHiddenByResize = false;
	lastWindowWidth = typeof window === "undefined" ? 0 : window.innerWidth;

	sourcePad = React.createRef<SourcePad>();
	outputEditor = React.createRef<OutputEditor>();
	/// Picked in the input while the output is on another tab
	threadToReveal?: number;
	/// The user turned the threads on, and they aren't ready yet.
	opensFirstThread = false;

	/// Making a new view each time would draw the ribbons again.
	threadView = memoizeLast(makeThreadView);

	receipt: number | undefined;
	lastStoreUpdate = Date.now();
	generateSeq = 0;

	get storeState(): RootState {
		return this.props.store.getState();
	}

	get flattenedOutput(): string | undefined {
		const files = this.state.output;
		if (files === undefined) {
			return undefined;
		}
		const names = Object.keys(files);
		if (names.length === 0) {
			return undefined;
		}
		const linesOf = (file: unknown): string[] => {
			if (file && typeof file === "object" && Array.isArray((file as { lines?: unknown }).lines)) {
				return (file as { lines: unknown[] }).lines.map((line) =>
					typeof line === "string" ? line : String(line),
				);
			}
			if (typeof file === "string") {
				return file.split("\n");
			}
			return [];
		};
		if (names.length === 1) {
			const lines = linesOf(files[names[0]]);
			return lines.length === 0 ? undefined : lines.join("\n");
		}
		const combined = names.flatMap((name) => [
			`// ${name}`,
			"",
			...linesOf(files[name]),
		]);
		return combined.length === 0 ? undefined : combined.join("\n");
	}

	get jsonSizeBytes(): number {
		const encoder = new TextEncoder();
		return _.sumBy(this.source.sources, (source) =>
			_.sumBy(
				source.samples,
				(sample) => encoder.encode(sample.source).byteLength,
			),
		);
	}

	renderAsync = debounce(() => {
		void this.runGenerate();
	}, 10);

	private async runGenerate() {
		const seq = ++this.generateSeq;
		try {
			const message = this.getGenerateRequest();
			// Editing changes the sources in place
			const threadSources = _.cloneDeep(message.sources);
			this.receipt = message.receipt;
			this.setState({ rendering: true, generateError: undefined });
			this.displayProgressToast("Analyzing sample data...");
			// Let the placeholder paint before we block on quicktype.
			await new Promise<void>((resolve) => {
				setTimeout(resolve, 0);
			});
			if (seq !== this.generateSeq) {
				return;
			}
			const start = performance.now();
			const { result, error, threads } = await generateFiles(message);
			const generateTime = performance.now() - start;
			if (seq !== this.generateSeq) {
				return;
			}
			this.onAsyncRenderResult({
				receipt: message.receipt,
				result,
				error,
				threads,
				threadSources,
			});
			if (result === undefined || embedded) {
				return;
			}
			if (generateTime > MAX_GENERATE_TIME_FOR_TRIALS) {
				this.setState({ unusedOptions: neverUsedOptions(message) });
			} else {
				void this.updateUnusedOptions(
					{ ...message, sources: threadSources },
					result,
					seq,
				);
			}
		} catch (error) {
			if (seq !== this.generateSeq) {
				return;
			}
			this.dismissProgressToast();
			const message =
				error instanceof Error
					? error.message
					: "Couldn't generate types from the current input.";
			this.setState({ rendering: false, generateError: message });
			Toaster.show({
				message,
				intent: Intent.DANGER,
				icon: "error",
			});
		}
	}

	private async updateUnusedOptions(
		request: GenerateRequest,
		output: Files,
		seq: number,
	) {
		const isCurrent = () => seq === this.generateSeq;
		const unusedOptions = await findUnusedOptions(request, output, async () => {
			await new Promise((resolve) => {
				setTimeout(resolve, OPTION_TRIAL_PAUSE);
			});
			return isCurrent();
		});
		if (unusedOptions !== undefined && isCurrent()) {
			this.setState({ unusedOptions });
		}
	}

	renderAsyncDebounced = debounce(this.renderAsync, minimumStoreUpdateInterval);

	constructor(props: AppProps) {
		super(props);

		let { showThreads } = this.storeState.optionsPad;
		this.props.store.subscribe(() => {
			this.forceUpdate();

			if (this.storeState.optionsPad.showThreads !== showThreads) {
				showThreads = this.storeState.optionsPad.showThreads;
				this.opensFirstThread = this.wantsThreads && isNarrowScreen();
			}

			// We watch for all state changes, but only render if the receipt will change
			const { receipt } = this.getGenerateRequest();
			if (receipt !== this.receipt) {
				const elapsedSinceLastStateChange = Date.now() - this.lastStoreUpdate;
				if (elapsedSinceLastStateChange < minimumStoreUpdateInterval) {
					// Throttle rendering if state is changing continuously
					this.renderAsyncDebounced();
				} else {
					// Update instantly otherwise
					// (We could throttle all rendering but this makes quicktype feel really snappy)
					this.renderAsync();
				}
			}

			this.lastStoreUpdate = Date.now();
		});

		this.dragEnterCount = 0;
		this.state = {
			rendering: true,
			dragEntered: false,
			dragging: false,
			sidebarWidth: loadPaneWidth(SIDEBAR_PANE),
			optionsWidth: loadPaneWidth(OPTIONS_PANE),
			resizing: false,
			mobilePane: "input",
			unusedOptions: new Set(),
		};
	}

	private setMobilePane = (mobilePane: Pane) => {
		if (mobilePane !== this.state.mobilePane) {
			sendEvent("mobile pane", mobilePane);
			this.setState({ mobilePane }, () => {
				if (mobilePane === "output") this.revealPending();
			});
		}
	};

	private get wantsThreads(): boolean {
		return (
			!embedded &&
			this.storeState.optionsPad.showThreads === true &&
			canTrace(this.source.sourceType)
		);
	}

	/// The threads to show, if the input has any and the user wants them.
	private get visibleThreads(): ThreadView | undefined {
		const { threads, pickedThread } = this.state;
		if (!this.wantsThreads || !threads?.length) {
			return undefined;
		}
		return this.threadView(threads, this.state.threadSources ?? [], pickedThread);
	}

	private get ribbonsWidth(): number {
		return this.visibleThreads === undefined ? 0 : RIBBONS_WIDTH;
	}

	private pickThread(
		thread: number,
		where: "input" | "output" | "label",
		then: () => void = () => {},
	) {
		const name = this.state.threads?.[thread]?.name;
		// Picking it again in the output puts it back
		const isSame = where === "output" && this.state.pickedThread === name;
		sendEvent("pick thread", isSame ? "none" : where);
		this.setState({ pickedThread: isSame ? undefined : name }, then);
	}

	/// A narrow screen has no ribbons, and the first type is often further down,
	/// so turning the threads on could look like it did nothing.
	private openFirstThread() {
		this.opensFirstThread = false;
		const view = this.visibleThreads;
		if (view === undefined) return;
		const { threads, focus } = view;
		const colored = threads.findIndex((t) => isExplained(t) && !t.isWhole);
		const thread = focus ?? (colored >= 0 ? colored : threads.findIndex(isExplained));
		if (thread < 0) return;
		this.setState({ pickedThread: threads[thread].name }, () => {
			this.threadToReveal = thread;
			if (this.state.mobilePane === "output") this.revealPending();
			else this.setMobilePane("output");
		});
	}

	private revealPending() {
		if (this.threadToReveal === undefined) return;
		this.outputEditor.current?.revealThread(this.threadToReveal);
		this.threadToReveal = undefined;
	}

	private pickThreadInInput = (thread: number) => {
		this.pickThread(thread, "input", () => {
			if (isNarrowScreen()) this.threadToReveal = thread;
			else this.outputEditor.current?.revealThread(thread);
		});
	};

	private pickThreadInOutput = (thread: number) => {
		this.pickThread(thread, "output", () => {
			const { pickedThread, threads } = this.state;
			if (pickedThread === undefined) return;
			if (this.outputEditor.current?.isCompact) {
				this.outputEditor.current.revealThread(thread);
			}
			if (isNarrowScreen()) return;
			const { sources, selectedNode } = this.source;
			const { source, sample } = sampleOfNode(sources, selectedNode);
			const regions = threads?.[thread]?.regions.filter(
				(region) => region.source === source && region.sample === sample,
			);
			const { editor } = this.state;
			if (!regions?.length || editor === undefined) return;
			if (!regions.some(({ firstRow }) => editor.isRowVisible(firstRow))) {
				this.sourcePad.current?.showRow(regions[0].firstRow);
			}
		});
	};

	private revealThread = (thread: number) => {
		this.pickThread(thread, "label", () =>
			this.outputEditor.current?.revealThread(thread),
		);
	};

	/// Shows a part of the JSON on a narrow screen, where it is on another tab.
	private showRegion = ({ source, sample, firstRow }: Region) => {
		const { sources } = this.source;
		if (sources.length > 1 || sources[0].samples.length > 1) {
			const node =
				_.sumBy(sources.slice(0, source), (s) => s.samples.length + 1) +
				sample +
				1;
			this.props.store.dispatch(setSourceState({ selectedNode: node }));
		}
		sendEvent("show thread in input");
		this.setState({ mobilePane: "input" }, () => {
			this.sourcePad.current?.showRow(firstRow);
		});
	};

	private hideOptions() {
		if (this.storeState.layout.displayOptions) {
			this.props.store.dispatch(setLayout({ displayOptions: false }));
		}
	}

	private get showOptions(): boolean {
		return !embedded && this.storeState.layout.displayOptions;
	}

	private get sidebarMaxWidth(): number {
		const optionsWidth = this.showOptions ? this.state.optionsWidth : 0;
		return Math.max(
			SIDEBAR_PANE.minWidth,
			window.innerWidth -
				optionsWidth -
				this.ribbonsWidth -
				OUTPUT_MIN_WIDTH,
		);
	}

	private get optionsMaxWidth(): number {
		return Math.max(
			OPTIONS_PANE.minWidth,
			window.innerWidth -
				this.state.sidebarWidth -
				this.ribbonsWidth -
				OUTPUT_MIN_WIDTH,
		);
	}

	private setSidebarWidth = (sidebarWidth: number) => {
		if (sidebarWidth === this.state.sidebarWidth) {
			return;
		}
		this.setState({ sidebarWidth });
		if (!this.state.resizing) {
			storage.save(SIDEBAR_PANE.storageKey, sidebarWidth);
		}
	};

	private setOptionsWidth = (optionsWidth: number) => {
		if (optionsWidth === this.state.optionsWidth) {
			return;
		}
		this.setState({ optionsWidth });
		if (!this.state.resizing) {
			storage.save(OPTIONS_PANE.storageKey, optionsWidth);
		}
	};

	private setSidebarResizing = (resizing: boolean) => {
		this.setState({ resizing });
		if (!resizing) {
			storage.save(SIDEBAR_PANE.storageKey, this.state.sidebarWidth);
			sendEvent("resize sidebar", undefined, this.state.sidebarWidth);
		}
	};

	private setOptionsResizing = (resizing: boolean) => {
		this.setState({ resizing });
		if (!resizing) {
			storage.save(OPTIONS_PANE.storageKey, this.state.optionsWidth);
			sendEvent("resize options", undefined, this.state.optionsWidth);
		}
	};

	componentDidMount() {
		const { store } = this.props;
		const { userState, optionsPad } = store.getState();

		sendTips(store.getState());
		store.dispatch(
			setUserState({
				...userState,
				visits: userState.visits + 1,
			}),
		);

		signal.subscribe("DownloadOutput", () => this.downloadSource());
		signal.subscribe("SourcePasted", () => {
			if (isNarrowScreen()) {
				this.switchToOutputWhenRendered = true;
			}
		});

		analytics.sendUserLanguage(optionsPad.language);

		// Store updates usually kick this off (visit increment). Call it
		// here too so a matching initial receipt cannot skip generation.
		this.renderAsync();

		// The options panel doesn't fit in narrow windows, so hide it when
		// the window shrinks past the threshold and bring it back when it
		// grows again (but leave it alone for e.g. phone keyboard resizes).
		window.addEventListener("resize", () => {
			const width = window.innerWidth;
			if (
				width < OPTIONS_AUTO_HIDE_MAX_WIDTH &&
				this.lastWindowWidth >= OPTIONS_AUTO_HIDE_MAX_WIDTH
			) {
				this.optionsHiddenByResize = this.storeState.layout.displayOptions;
				this.hideOptions();
			} else if (
				width >= OPTIONS_AUTO_HIDE_MAX_WIDTH &&
				this.optionsHiddenByResize
			) {
				this.optionsHiddenByResize = false;
				store.dispatch(setLayout({ displayOptions: true }));
			}
			this.lastWindowWidth = width;
		});
	}

	render() {
		return (
			<UnusedOptionsContext.Provider value={this.state.unusedOptions}>
				{this.renderApp()}
			</UnusedOptionsContext.Provider>
		);
	}

	private renderApp() {
		const output = this.flattenedOutput;
		const numberOfOutputFiles =
			this.state.output === undefined ? 0 : _.size(this.state.output);
		const showOptions = this.showOptions;
		const threads = this.visibleThreads;
		const { sources, selectedNode, sourceType, sample } = this.source;
		const { language } = this.storeState.optionsPad;

		return (
			<div
				className={classNames("app", `mobile-${this.state.mobilePane}`, {
					dragging: this.state.dragging,
					resizing: this.state.resizing,
					framed: !embedded,
					"options-open": showOptions,
				})}
				onDrop={this.drop}
				onDragEnter={(e) => this.dragEnter(e)}
				onDragLeave={(e) => this.dragLeave(e)}
				onDragExit={(e) => this.dragLeave(e)}
				onDragOver={(e) => this.dragOver(e)}
				onDragEnd={(e) => this.dragEnd(e)}
			>
				{this.state.dragEntered ? <div className="drop-target" /> : null}
				<NavBar
					language={this.storeState.optionsPad.language}
					output={output}
					numberOfOutputFiles={numberOfOutputFiles}
				/>
				<PaneSwitch
					value={this.state.mobilePane}
					onChange={this.setMobilePane}
				/>
				<div
					className="main"
					style={
						{
							"--sidebar-width": `${this.state.sidebarWidth}px`,
							"--instruments-width": `${this.state.optionsWidth}px`,
						} as React.CSSProperties
					}
				>
					<SourcePad
						ref={this.sourcePad}
						store={this.props.store}
						threads={threads}
						onEditorLoad={(editor) => this.setState({ editor })}
						onPickThread={this.pickThreadInInput}
					/>
					<SplitHandle
						aria-label="Resize input pane"
						// The open options panel can limit the pane to less than its
						// saved width
						value={Math.min(this.state.sidebarWidth, this.sidebarMaxWidth)}
						min={SIDEBAR_PANE.minWidth}
						max={this.sidebarMaxWidth}
						defaultValue={SIDEBAR_PANE.defaultWidth}
						onChange={this.setSidebarWidth}
						onDraggingChange={this.setSidebarResizing}
					/>
					{threads === undefined ? null : (
						<ThreadRibbons
							editor={this.state.editor}
							view={threads}
							{...sampleOfNode(sources, selectedNode)}
							onReveal={this.revealThread}
						/>
					)}
					<OutputEditor
						ref={this.outputEditor}
						threads={threads}
						documentKey={`${language}/${sourceType}/${sample}`}
						onPickThread={this.pickThreadInOutput}
						onShowRegion={this.showRegion}
						store={this.props.store}
						rendering={this.state.rendering}
						source={output}
						numberOfOutputFiles={numberOfOutputFiles}
						error={this.state.generateError}
						jsonSizeBytes={this.jsonSizeBytes}
						language={this.storeState.optionsPad.language}
						languageOptions={
							this.storeState.optionsPad.options[
								this.storeState.optionsPad.language
							]
						}
						sourceType={sourceType}
					/>
					{showOptions ? (
						<SplitHandle
							aria-label="Resize options panel"
							inverted={true}
							value={this.state.optionsWidth}
							min={OPTIONS_PANE.minWidth}
							max={this.optionsMaxWidth}
							defaultValue={OPTIONS_PANE.defaultWidth}
							onChange={this.setOptionsWidth}
							onDraggingChange={this.setOptionsResizing}
						/>
					) : null}
					<OptionsPad
						store={this.props.store}
						className={classNames({ hidden: !showOptions })}
					/>
				</div>
			</div>
		);
	}

	private async downloadSource() {
		const files = this.state.output;
		const [{ topLevelName }] = this.storeState.sourcePad.sources;
		const language = defined(
			languageNamed(this.storeState.optionsPad.language),
		);

		if (files === undefined) {
			return;
		}

		const filenames = Object.getOwnPropertyNames(files);

		if (filenames.length === 1) {
			const filename = filenames[0];
			const file = files[filename];
			download(
				file.lines.join("\n"),
				filename === "stdout"
					? `${topLevelName}.${language.extension}`
					: filename,
				"text/plain",
			);
		} else {
			sendEvent("download zip");
			const name = `${topLevelName} ${language.displayName} (quicktype)`;
			const zip = new JSZip();
			const folder = zip.folder(name);
			for (const filename of filenames) {
				const source = files[filename].lines.join("\n");
				folder?.file(filename, source);
			}
			const data = await zip.generateAsync({ type: "blob" });
			download(data, `${name}.zip`, "application/zip");

			Toaster.show({
				message: "Downloaded zip file with source",
				intent: Intent.SUCCESS,
				icon: "tick",
				timeout: 3500,
			});
		}
	}

	private getGenerateRequest(): GenerateRequest {
		const { optionsPad, sourcePad } = this.storeState;
		const lang = optionsPad.language;
		const languageOptions = optionsPad.options[lang];
		const options: Partial<Options> = {
			lang,
			...languageOptions,
			leadingComments: sourcePad.leadingComments,
			fixedTopLevels: sourcePad.sourceType === SourceType.Postman,
			// Left out otherwise, because it takes time for large JSON
			...(this.wantsThreads ? { traceTypes: true } : {}),
		};
		const sourceType = this.source.sourceType;
		const sources = this.source.sources;
		return {
			options,
			sourceType,
			sources,
			receipt: hashCode().value([options, sourceType, sources]),
		};
	}

	private clearPendingProgressToast() {
		if (this.progressToastTimer !== undefined) {
			clearInterval(this.progressToastTimer);
			this.progressToastTimer = undefined;
		}
	}

	private dismissProgressToast() {
		this.clearPendingProgressToast();
		if (this.progressToast) {
			Toaster.dismiss(this.progressToast.id);
			this.progressToast = undefined;
		}
	}

	private displayProgressToast(message: string) {
		this.clearPendingProgressToast();

		const props: ToastProps = {
			className: "progress-toast",
			message: (
				<div className="progress">
					{message}
					<ProgressBar />
				</div>
			),
			timeout: 60 * 1000,
		};

		this.progressToastTimer = setTimeout(() => {
			this.progressToastTimer = undefined;

			if (this.progressToast) {
				Toaster.show(props, this.progressToast.id);
			} else {
				this.progressToast = { id: Toaster.show(props), time: new Date() };
			}
		}, PROGRESS_TOAST_WAIT);
	}

	private onAsyncRenderResult({
		receipt,
		result,
		error,
		threads,
		threadSources,
	}: AsyncSerializedRenderResult) {
		if (this.receipt !== receipt) {
			return;
		}

		this.clearPendingProgressToast();

		if (this.progressToast) {
			const { id, time } = this.progressToast;
			this.progressToast = undefined;

			setTimeout(() => {
				// Keep the toast on screen for at least a second so it doesn't flash
				const elapsedSincePresented = new Date().getTime() - time.getTime();
				const dismissDelay =
					elapsedSincePresented > PROGRESS_TOAST_MIN_DURATION
						? 0
						: PROGRESS_TOAST_MIN_DURATION - elapsedSincePresented;
				setTimeout(() => Toaster.dismiss(id), dismissDelay);
			}, 200 /* wait for output editor to fade in to avoid stuttering*/);
		}

		// Always clear the loading flag, including on errors. Leaving it
		// true kept the output pane dimmed/empty after a failed generate.
		this.setState({
			rendering: false,
			generateError: error?.message,
			...(result !== undefined ? { output: result, threads, threadSources } : {}),
		});

		if (result !== undefined) {
			if (this.asyncRenderErrorToastKey !== undefined) {
				Toaster.dismiss(this.asyncRenderErrorToastKey);
				this.asyncRenderErrorToastKey = undefined;
			}
			if (this.switchToOutputWhenRendered) {
				this.switchToOutputWhenRendered = false;
				this.setMobilePane("output");
			}
			if (this.opensFirstThread && threads !== undefined) {
				// Once the output shows them
				this.setState({}, () => this.openFirstThread());
			}
		} else if (error !== undefined) {
			this.switchToOutputWhenRendered = false;
			if (error.errorMessageKind !== undefined) {
				sendEvent("render error", error.errorMessageKind);
			}
			const props: ToastProps = {
				message: error.message,
				intent: Intent.DANGER,
				icon: "error",
				timeout: 30000,
			};
			if (this.asyncRenderErrorToastKey !== undefined) {
				Toaster.show(props, this.asyncRenderErrorToastKey);
			} else {
				this.asyncRenderErrorToastKey = Toaster.show(props);
			}
		}
	}

	get source(): SourcePadState {
		return this.props.store.getState().sourcePad;
	}

	private dragOver = (ev: React.DragEvent<HTMLDivElement>) => {
		ev.preventDefault();

		if (!this.state.dragging) {
			this.setState({ dragging: true });
		}

		ev.dataTransfer.dropEffect = "copy";
	};

	private drop = async (ev: React.DragEvent<HTMLDivElement>) => {
		ev.preventDefault();
		this.clearDragging();

		const files = getValidFiles(ev);
		if (files.length === 0) {
			Toaster.show({
				message: "Please drop JSON, OpenAPI, or TypeScript files",
				icon: "info-sign",
			});
			return;
		}

		this.displayProgressToast(
			files.length === 1 ? `Reading ${files[0].name}...` : "Reading files...",
		);
		try {
			const sample = await samples.fromFiles(files);
			sendEvent("drop", sample.sourceType, sample.sources.length);

			if (
				sample.sourceType === SourceType.Postman &&
				!sample.sources.some((s) => s.samples.length > 0)
			) {
				Toaster.show({
					intent: Intent.WARNING,
					message: "Postman collection must contain sample JSON responses",
					timeout: 8 * 1000,
				});
				return;
			}

			this.props.store.dispatch(
				setSourceState({
					sample: sample.name,
					sources: sample.sources,
					sourceType: sample.sourceType,
					leadingComments: sample.leadingComments,
					expandedNodes: [],
					selectedNode: 0,
				}),
			);
		} catch (e) {
			Toaster.show({
				message: "Couldn't read files",
				intent: Intent.DANGER,
			});
			return;
		} finally {
			setTimeout(() => this.dismissProgressToast(), 600);
		}
	};

	private clearDragging() {
		this.dragEnterCount = 0;
		this.setState({ dragging: false }, () => {
			setTimeout(() => this.setState({ dragEntered: false }), 300);
		});
	}

	private dragEnd(ev: React.DragEvent<HTMLDivElement>) {
		// Remove all of the drag data
		const dt = ev.dataTransfer;
		if (dt.items) {
			// Use DataTransferItemList interface to remove the drag data
			for (let i = 0; i < dt.items.length; i++) {
				dt.items.remove(i);
			}
		} else {
			// Use DataTransfer interface to remove the drag data
			ev.dataTransfer.clearData();
		}

		this.clearDragging();
	}

	private dragEnter = (ev: React.DragEvent<HTMLDivElement>) => {
		if (this.dragEnterCount === 0) {
			this.setState({ dragEntered: true }, () => {
				this.setState({ dragging: true });
			});
		}
		this.dragEnterCount += 1;
	};

	private dragLeave = (ev: React.DragEvent<HTMLDivElement>) => {
		this.dragEnterCount -= 1;
		if (this.dragEnterCount === 0) {
			this.setState({ dragging: false });
		}
	};
}

export default App;
