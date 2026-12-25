import * as React from "react";
import classNames from "classnames";

import type { Store, Unsubscribe } from "redux";
import _ from "lodash";
import { includes } from "lodash";

import { JSONSyntaxError, parseJSONSamples } from "quicktype-core";

import {
	Button,
	Intent,
	Popover,
	type ToastProps,
	Tree,
	type TreeNodeInfo,
} from "../../ui";

import { type Ace, Range } from "ace-builds";
import { AceEditor } from "./style";

import "ace-builds/src-noconflict/mode-json5";
import "ace-builds/src-noconflict/mode-typescript";
import "ace-builds/src-noconflict/theme-github";
import "ace-builds/src-noconflict/theme-github_dark";

import "../../styles/SourcePad.css";

import * as analytics from "../../analytics";
import { type Source, type Sample, SourceType } from "../../quicktype";
import { openAPIModes } from "../../openAPIMode";
import { sourceTypeForEdit } from "../../sourceTypeForEdit";
import SampleMenu from "../SampleMenu";
import Toaster from "../Toaster";
import { sourceTypeColors, tints } from "../../iconColors";
import { lookupSample } from "../../samples";
import type { RootState, SourcePadState } from "../../types";
import { getPreferredTheme, subscribeTheme, type ColorScheme } from "../../theme";
import { setSourceNodeExpanded, setSourceState } from "../../actions";
import { isNarrowScreen } from "../../layout";
import { lockEditorScroll } from "../../scrollLock";
import * as signal from "../../signals";
import {
	rowRuns,
	rowsMatch,
	sampleOfNode,
	threadClassName,
	threadRuns,
	type ThreadView,
} from "../../threads";

// import * as browser from "bowser";
const browser = { mobile: false };

function nojson(s: string) {
	return s.replace(".json", "");
}

function traverse(
	sources: Source[],
	visit: (id: number, s: Source | Sample) => void,
) {
	let id = 0;
	sources.forEach((source: Source) => {
		visit(id++, source);
		source.samples.forEach((sample: Sample) => visit(id++, sample));
	});
}

interface Props {
	store: Store<RootState>;
	threads?: ThreadView;
	onEditorLoad(editor: Ace.Editor): void;
	/// The user clicked a row that belongs to a thread
	onPickThread(thread: number): void;
}

interface State {
	/// This state may be ahead of the store, pending an update during typing
	state: SourcePadState;
	error?: { line: number; key: string };
	colorScheme: ColorScheme;
}

function isSample(x: Sample | Source | undefined): x is Sample {
	return !!x && "source" in x;
}

function isSource(x: Sample | Source | undefined): x is Source {
	return !!x && "topLevelName" in x;
}

function reformat(json: string): string {
	try {
		return JSON.stringify(JSON.parse(json), null, 2);
	} catch (e) {
		return json;
	}
}

function prettify(source: Source) {
	source.samples = source.samples.map((sample) => {
		sample.source = reformat(sample.source);
		return sample;
	});
	return source;
}

function editorMode(
	sourceType: SourceType,
	source: string,
): string | Ace.SyntaxMode {
	switch (sourceType) {
		case SourceType.TypeScript:
			return "typescript";
		case SourceType.OpenAPI:
			return source.trimStart().startsWith("{")
				? openAPIModes.json
				: openAPIModes.yaml;
		default:
			return "json5";
	}
}

class SourcePad extends React.Component<Props, State> {
	unsubscribe!: Unsubscribe;
	unsubscribeTheme?: () => void;
	editor?: Ace.Editor;
	editorResizeObserver?: ResizeObserver;
	nameEntry!: HTMLInputElement;
	threadMarkers: number[] = [];
	/// Whether the next change replaces everything
	isReplacing = false;

	sendEditEventDebounced = _.debounce(
		() => this.sendEvent("edit source"),
		10000,
	);

	public set sources(sources: Source[]) {
		const formatted = sources.map(prettify);
		const numSamples = _(sources)
			.map((s: Source) => s.samples.length)
			.sum();
		this.props.store.dispatch(
			setSourceState({
				sources: formatted,
				sourceType: numSamples > 1 ? SourceType.Multiple : SourceType.JSON,
			}),
		);
		this.scrollTop();
	}

	constructor(props: Props) {
		super(props);
		this.state = {
			state: props.store.getState().sourcePad,
			colorScheme: getPreferredTheme(),
		};
	}

	sendEvent(name: string, label?: string, value?: number) {
		analytics.sendEvent("SourcePad", name, label, value);
	}

	componentDidMount() {
		this.unsubscribe = this.props.store.subscribe(() => {
			const { sourcePad } = this.props.store.getState();
			this.setState({ state: sourcePad }, () => {
				if (sourcePad.sources.length === 0) {
					this.loadSample();
				}
				this.forceUpdate();
			});
		});

		this.unsubscribeTheme = subscribeTheme((colorScheme) => {
			this.setState({ colorScheme }, () => this.syncAceTheme());
		});
	}

	componentDidUpdate(prevProps: Props, prevState: State) {
		if (
			prevProps.threads !== this.props.threads ||
			prevState.state !== this.state.state
		) {
			this.syncThreadMarkers();
		}
	}

	private get selectedPlace() {
		const { sources, selectedNode } = this.sourceState;
		return sampleOfNode(sources, selectedNode || 0);
	}

	/// Colors the rows that threads lead from.
	private syncThreadMarkers() {
		const session = this.editor?.getSession();
		if (session === undefined) {
			return;
		}
		for (const marker of this.threadMarkers) {
			session.removeMarker(marker);
		}
		this.threadMarkers = [];

		const { threads: view } = this.props;
		if (
			view === undefined ||
			!rowsMatch(view, this.selectedPlace, session.getLength())
		) {
			return;
		}
		const { threads, focus, oneAtATime } = view;
		const { source, sample } = this.selectedPlace;
		const add = (thread: number, firstRow: number, lastRow: number) => {
			const className = `thread-marker ${threadClassName(view, thread)}`;
			const range = new Range(firstRow, 0, lastRow, 1);
			this.threadMarkers.push(
				session.addMarker(range, className, "fullLine", false),
			);
		};
		const runs = rowRuns(threads, source, sample);
		if (
			focus !== undefined &&
			(oneAtATime || !runs.some(({ thread }) => thread === focus))
		) {
			for (const run of threadRuns(threads, focus, source, sample)) {
				add(focus, run.firstRow, run.lastRow);
			}
		}
		for (const { thread, firstRow, lastRow } of runs) {
			if (oneAtATime && thread === focus) continue;
			add(thread, firstRow, lastRow);
		}
	}

	showRow(row: number) {
		const editor = this.editor;
		if (editor === undefined) {
			return;
		}
		editor.resize(true);
		if (!editor.isRowFullyVisible(row)) {
			editor.scrollToLine(Math.max(0, row - 3), false, false, () => ({}));
		}
	}

	private syncAceTheme() {
		const editor = this.editor;
		if (!editor) {
			return;
		}
		const dark = this.state.colorScheme === "dark";
		const themeClass = dark ? "ace-github-dark" : "ace-github";
		const el = editor.container;
		el.classList.remove("ace-github", "ace-github-dark", "ace-tm");
		el.classList.add(themeClass);
		el.classList.toggle("ace_dark", dark);
		editor.setTheme(dark ? "ace/theme/github_dark" : "ace/theme/github");
	}

	private onEditorLoad = (editor: Ace.Editor) => {
		this.editor = editor;
		this.props.onEditorLoad(editor);
		editor.container.addEventListener("click", ({ clientX, clientY }) => {
			const { row } = editor.renderer.screenToTextCoordinates(clientX, clientY);
			this.pickThreadAt(row);
		});
		this.syncAceTheme();
		lockEditorScroll(editor);
		editor.renderer.setPadding(12);
		editor.renderer.setScrollMargin(8, 8, 0, 0);
		// The editor is sized by flexbox and the draggable split handle, so
		// ace has to be told whenever its container changes size.
		if (typeof ResizeObserver !== "undefined") {
			this.editorResizeObserver?.disconnect();
			this.editorResizeObserver = new ResizeObserver(() => editor.resize());
			this.editorResizeObserver.observe(editor.container);
		}
		editor.on("paste", () => {
			const { column, row } = editor.selection.getSelectionAnchor();
			// Rough heuristic
			const wholeSelection = column === 0 && row === 0;
			if (!wholeSelection) {
				return;
			}

			this.isReplacing = true;
			this.sendEvent("paste");
			signal.send("SourcePasted");
			setImmediate(() => {
				this.isReplacing = false;
				// Focusing the name field on a phone would pop the keyboard
				// right after the user pasted; leave focus alone there.
				if (!isNarrowScreen()) {
					this.nameEntry.select();
				}
				this.scrollTop();
			});
		});
	};

	componentWillUnmount() {
		this.unsubscribe();
		this.unsubscribeTheme?.();
		this.editorResizeObserver?.disconnect();
	}

	private pickThreadAt(row: number) {
		const { threads: view } = this.props;
		if (view === undefined || this.editor?.selection.isEmpty() === false) {
			return;
		}
		const { source, sample } = this.selectedPlace;
		const run = rowRuns(view.threads, source, sample).find(
			({ firstRow, lastRow }) => firstRow <= row && row <= lastRow,
		);
		if (run !== undefined && !view.threads[run.thread].isWhole) {
			this.props.onPickThread(run.thread);
		}
	}

	shouldLint(source: string) {
		return source.length < 1024 * 500;
	}

	lint(source: string): JSONSyntaxError | undefined {
		// quicktype reports errors in these when it generates the output.
		const isJSON = !includes(
			[SourceType.TypeScript, SourceType.OpenAPI],
			this.sourceState.sourceType,
		);
		if (isJSON && this.shouldLint(source)) {
			try {
				parseJSONSamples(source);
			} catch (error) {
				// Anything else is for quicktype to report.
				if (error instanceof JSONSyntaxError) {
					this.displayJSONError(error.line, error.message);
					return error;
				}
			}
		}

		Toaster.clear();
		this.setState({ error: undefined });

		return undefined;
	}

	displayJSONError = (line: number, message: string) => {
		this.sendEvent("lint error");

		const props: ToastProps = {
			message,
			timeout: 30000,
			intent: Intent.DANGER,
			icon: "error",
		};
		if (this.state.error) {
			Toaster.show(props, this.state.error.key);
		} else {
			const error = { key: Toaster.show(props), line };
			this.setState({ error });
		}
	};

	scrollTop = () => {
		const editor = this.editor;
		if (editor === undefined) {
			return;
		}
		editor.resize(true);
		editor.scrollToLine(0, false, true, () => ({}));
		editor.gotoLine(0, 0, true);
	};

	/// Sets the state within the component, which should be broadcast
	/// after a delay. This is where we throttle changes that we don't
	/// want to happen immediately
	// tslint:disable-next-line:member-ordering
	setSourceStateTimer?: number;
	setSourceState(state: Partial<SourcePadState>) {
		if (this.setSourceStateTimer !== undefined) {
			clearTimeout(this.setSourceStateTimer);
			this.setSourceStateTimer = undefined;
		}

		this.setState(
			{
				state: {
					...this.state.state,
					...state,
				},
			},
			() => {
				// Replacing the text is two changes, whose callbacks can both
				// run after both calls above cleared the timer.
				window.clearTimeout(this.setSourceStateTimer);
				this.setSourceStateTimer = window.setTimeout(() => {
					// We also wait a while before attempting to lint
					const lintError = this.lint(this.selectedSource);
					// We only set global state if we don't have a lint issue
					if (lintError === undefined) {
						this.setSourceStateImmediate(this.state.state);
					}
				}, 1200);
			},
		);
	}

	setSourceStateImmediate(state: Partial<SourcePadState>) {
		const newState = {
			...this.state.state,
			...state,
		};
		this.props.store.dispatch(setSourceState(newState));
	}

	loadSample = (name?: string) => {
		const sampleName = name || this.sourceState.sample;
		const sourceInfo = lookupSample(sampleName);

		if (undefined === sourceInfo) {
			Toaster.show({
				message: `${sampleName} not found`,
				intent: Intent.DANGER,
				icon: "error",
			});
			return;
		}

		if (this.state.error) {
			Toaster.dismiss(this.state.error.key);
		}

		const expandedNodes = Array<number>();
		traverse(sourceInfo.sources, (id, s) => {
			if (isSource(s) && s.samples.length > 1) {
				expandedNodes.push(id);
			}
		});

		this.setSourceStateImmediate({
			sample: sampleName,
			sources: sourceInfo.sources,
			sourceType: sourceInfo.sourceType,
			leadingComments: sourceInfo.leadingComments,
			expandedNodes,
			selectedNode: 0,
		});
		this.setState({ error: undefined });

		// We have to wait for redux to pass our new source state
		// to accurately resize the editor. This is a hack to get
		// scrollTop at the end of the event queue.
		setImmediate(() => this.scrollTop());
	};

	get selectedName(): string {
		const selected = this.selectedSourceOrSample;
		if (isSample(selected)) {
			return selected.name;
		} else if (isSource(selected)) {
			return selected.topLevelName;
		}
		return "";
	}

	set selectedName(name: string) {
		const id = this.sourceState.selectedNode || 0;
		const selected = this.selectedSourceOrSample;
		if (isSample(selected)) {
			this.setSampleSource(id, _.merge(selected, { name }));
		} else if (isSource(selected)) {
			this.setSource(id, _.merge(selected, { topLevelName: name }));
		}
	}

	get selectedSource(): string {
		const id = this.sourceState.selectedNode;
		if (undefined !== id) {
			const sample = this.getClosestSample(id);
			if (sample) {
				return sample.source;
			}
		}
		return "";
	}

	set selectedSource(source: string) {
		const id = this.sourceState.selectedNode;
		if (undefined !== id) {
			const sample = this.getClosestSample(id);
			if (sample) {
				this.setSampleSource(id, _.merge(sample, { source }));
			}
		}
		this.sendEditEventDebounced();
	}

	get selectedSourceOrSample(): Source | Sample | undefined {
		return this.getSourceOrSample(this.sourceState.selectedNode || 0);
	}

	getSourceOrSample(id: string | number): Source | Sample | undefined {
		let source: Source | undefined;
		let sample: Sample | undefined;
		this.mapSources(
			this.sourceState.sources,
			id,
			(s) => (source = s),
			(s) => (sample = s),
		);
		return sample || source;
	}

	get selectedParent(): { source: Source; id: number } | undefined {
		let source = this.selectedSourceOrSample;
		let id = this.sourceState.selectedNode;

		if (undefined === id || undefined === window.parent) {
			return undefined;
		}

		while (id > 0 && !isSource(source)) {
			id--;
			source = this.getSourceOrSample(id);
		}

		return isSource(source) ? { source, id } : undefined;
	}

	getClosestSample(id: string | number): Sample | undefined {
		const found = this.getSourceOrSample(id);
		if (isSample(found)) {
			return found;
		} else if (isSource(found)) {
			return found.samples[0];
		}
		return undefined;
	}

	setSource(id: string | number, source: Source) {
		const sources = this.mapSources(this.sourceState.sources, id, (old) =>
			_.assign(old, source),
		);
		this.setSourceStateImmediate({
			sources,
			sourceType: this.sourceState.sourceType,
		});
	}

	setSampleSource(id: string | number, sample: Sample) {
		const sources = this.mapSources(
			this.sourceState.sources,
			id,
			(source) => {
				// This ID matches a source, not a sample, so we merge this sample
				const sourceSamples = source.samples;
				sourceSamples[0] = sample;
				return _.merge(source, { samples: sourceSamples });
			},
			() => sample,
		);
		this.setSourceState({
			sources,
			sourceType: sourceTypeForEdit(
				this.sourceState.sourceType,
				sample.source,
				this.isReplacing,
			),
		});
	}

	mapSources(
		sources: Source[],
		id: string | number,
		onSource: (s: Source) => Source,
		onSample: (s: Sample) => Sample = (x) => x,
	): Source[] {
		let ids = 0;
		const child = (sample: Sample) => {
			const thisId = ids++;
			return id === thisId ? onSample(sample) : sample;
		};
		const top = (source: Source): Source => {
			const thisId = ids++;
			const newSource = id === thisId ? onSource(source) : source;
			return _.assign(newSource, { samples: source.samples.map(child) });
		};
		return sources.map(top);
	}

	get tree(): TreeNodeInfo[] {
		let ids = 0;
		const toChild = ({
			name,
			source,
		}: { name?: string; source: string }): TreeNodeInfo => {
			const id = ids++;
			return {
				id,
				label: name || "sample.json",
				icon: "document",
				iconColor: sourceTypeColors[this.sourceState.sourceType],
				isSelected: id === this.sourceState.selectedNode,
			};
		};
		const toTop = (source: Source): TreeNodeInfo => {
			const id = ids++;
			return {
				id,
				label: source.topLevelName,
				isSelected: id === this.sourceState.selectedNode,
				isExpanded: includes(this.sourceState.expandedNodes, id),
				hasCaret: true,
				childNodes: source.samples.map(toChild),
			};
		};
		return this.sourceState.sources.map(toTop);
	}

	onSourceChange = (source: string) => {
		if (this.selectedSource === source) {
			return;
		}
		this.selectedSource = source;
	};

	addSource = () => {
		this.sendEvent("add source");

		const source: Source = {
			topLevelName: "TopLevel",
			samples: [
				{
					name: "sample.json",
					source: "{}",
				},
			],
		};

		this.setSourceStateImmediate({
			sources: [source, ...this.sourceState.sources],
			sourceType: this.sourceState.sourceType,
			selectedNode: 0,
			expandedNodes: this.sourceState.expandedNodes.map((i: number) => i + 2),
		});
		this.nameEntry.select();
	};

	addSample = () => {
		this.sendEvent("add sample");

		const parent = this.selectedParent;
		const selected = this.selectedSourceOrSample;

		if (undefined === parent) {
			return;
		}

		function incrementName(name: string) {
			if (undefined === parent) {
				return name;
			}
			const basename = nojson(name);
			const [, prefix] = /(.+)(\d+)/.exec(basename) || [null, basename];

			let i = 1;
			while (_.find(parent.source.samples, { name: `${prefix}${i}.json` })) {
				i++;
			}
			return `${prefix}${i}.json`;
		}

		let sample: Sample;
		if (isSample(selected)) {
			sample = {
				name: incrementName(selected.name),
				source: selected.source,
			};
		} else {
			sample = {
				name: incrementName("sample.json"),
				source: "{}",
			};
		}

		const newSamples = _.concat(parent.source.samples, [sample]);
		const sources = this.mapSources(
			this.sourceState.sources,
			parent.id,
			(source) => _.assign(source, { samples: newSamples }),
		);
		const expandedNodes = this.sourceState.expandedNodes
			.map((i: number) => i + 1)
			.concat(parent.id);

		this.setSourceStateImmediate({
			sources,
			sourceType: this.sourceState.sourceType,
			expandedNodes,
			selectedNode: parent.id + newSamples.length,
		});

		this.nameEntry.select();
		this.nameEntry.selectionEnd = sample.name.indexOf(".");
	};

	idToSourceIndex(id: number): number {
		let count = id;
		let i = 0;
		for (const source of this.sourceState.sources) {
			if (count === 0) {
				return i;
			}
			i++;
			count = count - 1 - source.samples.length;
		}
		return this.sourceState.sources.length - 1;
	}

	trashSelected = () => {
		this.sendEvent("trash selected");

		const id = this.sourceState.selectedNode;
		if (undefined === id) {
			return;
		}

		const parent = this.selectedParent;
		if (parent) {
			let sources: Source[];
			let selectedNode: string | number = id;
			const sourceIndex = this.idToSourceIndex(parent.id);
			if (id === parent.id) {
				// We're deleting a source
				sources = this.sourceState.sources.filter((s, i) => i !== sourceIndex);
				selectedNode = Math.max(0, parent.id - 1);
			} else {
				// We're deleting a sample
				const sampleIndex = id - parent.id - 1;
				const newSamples = parent.source.samples.filter(
					(s, i) => i !== sampleIndex,
				);
				sources = this.mapSources(
					this.sourceState.sources,
					parent.id,
					(source) => _.assign(source, { samples: newSamples }),
				);
				if (newSamples.length === 0) {
					sources = this.sourceState.sources.filter(
						(s, i) => i !== sourceIndex,
					);
					selectedNode = Math.max(0, parent.id - 1);
				} else if (sampleIndex >= newSamples.length) {
					selectedNode = parent.id + sampleIndex;
				}
			}

			if (sources.length === 0) {
				sources = [
					{
						topLevelName: "TopLevel",
						samples: [{ name: "sample.json", source: "{}" }],
					},
				];
			}

			this.setSourceStateImmediate({ sources, selectedNode });
		}
	};

	private get sourceState(): SourcePadState {
		return this.state.state;
	}

	render() {
		return (
			<div
				className={classNames("sidebar", {
					multisource:
						!browser.mobile &&
						includes(
							[SourceType.Multiple, SourceType.Postman],
							this.sourceState.sourceType,
						),
				})}
			>
				<div className="controls">
					<label className="qt-label top-level">
						Name
						<input
							ref={(r) => {
								this.nameEntry = r as HTMLInputElement;
							}}
							className="qt-input"
							type="text"
							placeholder="Name"
							readOnly={embedded}
							value={this.selectedName}
							onChange={(e) => (this.selectedName = e.target.value)}
							dir="auto"
						/>
					</label>
					<Popover
						align={browser.mobile ? "start" : "end"}
						content={
							<SampleMenu
								onPickSample={(sample) => {
									this.sendEvent(`select sample`, sample);
									this.loadSample(sample);
								}}
							/>
						}
					>
						<Button
							className="sample-button"
							icon="folder-open"
							iconColor={tints.amber}
							aria-label="Load a sample"
							title="Load a sample"
							text={browser.mobile ? this.sourceState.sample : undefined}
						/>
					</Popover>
				</div>
				<div className="tree-container">
					<div className="tree-controls">
						<Button icon="plus" iconColor={tints.green} text="Type" onClick={this.addSource} />
						<Button
							icon="plus"
							iconColor={tints.green}
							text="Sample"
							className="disabled"
							onClick={this.addSample}
						/>
						<Button
							icon="trash"
							iconColor={tints.red}
							onClick={this.trashSelected}
						/>
					</div>
					<Tree
						contents={this.tree}
						onNodeCollapse={(node) =>
							this.props.store.dispatch(
								setSourceNodeExpanded(node.id as number, false),
							)
						}
						onNodeExpand={(node) =>
							this.props.store.dispatch(
								setSourceNodeExpanded(node.id as number, true),
							)
						}
						onNodeClick={(node) => {
							this.scrollTop();
							this.setSourceStateImmediate({ selectedNode: node.id as number });
						}}
					/>
				</div>
				<AceEditor
					onLoad={this.onEditorLoad}
					mode={editorMode(
						this.sourceState.sourceType,
						this.selectedSource,
					)}
					theme={
						this.state.colorScheme === "dark" ? "github_dark" : "github"
					}
					name="source"
					width="100%"
					height="100%"
					fontSize={14}
					readOnly={embedded}
					markers={
						this.state.error
							? [
									{
										startRow: this.state.error.line - 1,
										endRow: this.state.error.line - 1,
										startCol: 0,
										endCol: 1,
										className: "json-error-marker",
										type: "fullLine",
									},
								]
							: []
					}
					showGutter={false}
					value={this.selectedSource}
					onChange={this.onSourceChange}
					editorProps={{ $blockScrolling: Number.POSITIVE_INFINITY }}
					setOptions={{
						showPrintMargin: false,
						displayIndentGuides: false,
						// We lint JSON ourselves and the gutter is
						// hidden, so ace's worker annotations could never show;
						// its worker-json.js also isn't emitted by the vite build.
						useWorker: false,
					}}
				/>
			</div>
		);
	}
}

export default SourcePad;
