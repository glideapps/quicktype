import classNames from "classnames";
import * as React from "react";

import { escapeText, highlightLines } from "../highlightOutput";
import {
	excerpt,
	isExplained,
	type Region,
	type Thread,
	threadClassName,
	type ThreadView,
} from "../threads";

interface Block {
	key: string;
	html: string;
	/// The thread that the code is for
	thread?: number;
	isDeclaration?: boolean;
}

/// Reasons go into one column, this many characters after the longest line
/// that has one.
const NOTE_GAP = 3;
const TAB_SIZE = 4;

function widthOf(line: string): number {
	let width = 0;
	for (const char of line) {
		width += char === "\t" ? TAB_SIZE - (width % TAB_SIZE) : 1;
	}
	return width;
}

/// Adds the reasons to the lines of a thread. The column they go in is only
/// used where there is room. Otherwise there is a button after the type's name,
/// and the reasons go above the declaration.
function addNotes(
	html: string[],
	lines: readonly string[],
	thread: Thread,
) {
	const { name, nameLine, reason, members, regions, kind } = thread;
	if (!isExplained(thread)) return;

	const notes = members
		.filter(({ reasons }) => reasons.length > 0)
		.map(({ line, reasons }) => ({ line, text: reasons.join(". ") }));
	const lineWidths = [...notes, ...(reason ? [{ line: nameLine }] : [])].map(
		({ line }) => widthOf(lines[line]),
	);
	const column = Math.max(0, ...lineWidths) + NOTE_GAP;
	const style = (line: number) =>
		`style="--note-gap:${column - widthOf(lines[line])}ch"`;

	for (const { line, text } of notes) {
		html[line] +=
			`<span class="thread-note" ${style(line)}><span>${escapeText(text)}</span></span>`;
	}
	// Phones have less room after the name
	const noun = kind === "object" ? "object" : kind === "enum" ? "string" : "value";
	const count = `${regions.length} ${noun}${regions.length === 1 ? "" : "s"}`;
	const label = `Where ${name} comes from: ${reason ?? count}`;
	html[nameLine] +=
		`<button type="button" class="thread-note thread-button${
			reason ? "" : " thread-button-narrow"
		}" ${style(nameLine)} aria-label="${escapeText(label)}"><span class="thread-button-long">${escapeText(
			reason ?? "",
		)}</span><span class="thread-button-short">${count}</span></button>`;
}

function makeBlocks(
	source: string,
	language: string,
	threads: Thread[],
): Block[] {
	const lines = source.split("\n");
	const html = highlightLines(source, language);
	const blocks: Block[] = [];
	let next = 0;
	const addBlock = (last: number, extra: Partial<Block> = {}) => {
		if (last < next) return;
		blocks.push({
			key: String(next),
			// The line break at the end of a block doesn't show, but it keeps
			// an empty line at the end, and gets copied.
			html: `${html.slice(next, last + 1).join("\n")}\n`,
			...extra,
		});
		next = last + 1;
	};
	for (const [id, thread] of threads.entries()) {
		// Code of a type inside the code of another belongs to the outer one
		if (thread.lines.first < next) continue;
		addNotes(html, lines, thread);
		addBlock(thread.lines.first - 1);
		if (!isExplained(thread)) continue;
		addBlock(thread.declaration.last, { thread: id, isDeclaration: true });
		addBlock(thread.lines.last, { thread: id });
	}
	addBlock(lines.length - 1);
	return blocks;
}

function sentence(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/// More of them would push the type off the screen of a phone.
const EXCERPTS = 1;
const EXCERPT_LINES = 4;

/// Shows where a type comes from, above its declaration, so that both fit on
/// the screen of a phone even when the type is long. CSS hides it when
/// the reasons fit beside the code.
function ThreadDetail({
	thread,
	sources,
	onShowRegion,
}: {
	thread: Thread;
	sources: ThreadView["sources"];
	onShowRegion(region: Region): void;
}) {
	const { regions, reason, members, kind, isWhole } = thread;
	// All the places of an enum look the same, and all of the JSON is a lot
	const shown = kind === "enum" || isWhole ? [] : regions.slice(0, EXCERPTS);
	const numMore = regions.length - shown.length;
	const explained = members.filter(({ reasons }) => reasons.length > 0);
	return (
		<div className="thread-detail">
			<p className="thread-detail-title">
				{sentence(
					reason ??
						(isWhole ? "All of your JSON" : "From one place in your JSON"),
				)}
			</p>
			{explained.map(({ name, reasons }) => (
				<p key={name}>
					<code>{name}</code> {reasons.join(". ")}
				</p>
			))}
			{shown.map((region) => {
				const { text, moreLines } = excerpt(
					sources[region.source],
					region,
					EXCERPT_LINES,
				);
				return (
					<button
						type="button"
						className="thread-excerpt"
						key={`${region.source}/${region.sample}/${region.start}`}
						aria-label={`Show line ${region.firstRow + 1} in the input`}
						onClick={() => onShowRegion(region)}
					>
						<span className="thread-excerpt-line">
							Input, line {region.firstRow + 1}
						</span>
						<pre>{text}</pre>
						{moreLines > 0 ? <span>and {moreLines} more lines</span> : null}
					</button>
				);
			})}
			{shown.length > 0 && numMore > 0 ? <p>and {numMore} more</p> : null}
			{kind === "enum" ? (
				<button
					type="button"
					className="thread-excerpt thread-excerpt-line"
					onClick={() => onShowRegion(regions[0])}
				>
					Show the first in the input
				</button>
			) : null}
		</div>
	);
}

/// The generated code, with colors for the parts that threads lead to.
export function ThreadedCode({
	source,
	language,
	view,
	onPick,
	onShowRegion,
	onCopy,
}: {
	source: string;
	language: string;
	view: ThreadView;
	onPick(thread: number): void;
	onShowRegion(region: Region): void;
	onCopy(): void;
}) {
	const { threads } = view;
	const blocks = React.useMemo(
		() => makeBlocks(source, language, threads),
		[source, language, threads],
	);

	const pickFrom = (thread: number) => {
		// The click that ends a selection of text isn't for the thread
		if (window.getSelection()?.isCollapsed === false) return;
		onPick(thread);
	};

	return (
		<pre
			id="output"
			className="output-code hljs threaded"
			spellCheck={false}
			onCopy={onCopy}
		>
			{blocks.map(({ key, html, thread, isDeclaration }) =>
				thread === undefined ? (
					<code key={key} dangerouslySetInnerHTML={{ __html: html }} />
				) : (
					<React.Fragment key={key}>
						{isDeclaration && view.isPicked && view.focus === thread ? (
							<div
								className={threadClassName(view, thread)}
								data-thread-detail={thread}
							>
								<ThreadDetail
									thread={threads[thread]}
									sources={view.sources}
									onShowRegion={onShowRegion}
								/>
							</div>
						) : null}
						{/* The declaration has a button for the keyboard */}
						<code
							className={classNames(
								"thread-code",
								threadClassName(view, thread),
								{ "thread-rest": !isDeclaration },
							)}
							data-thread={isDeclaration ? thread : undefined}
							onClick={() => pickFrom(thread)}
							dangerouslySetInnerHTML={{ __html: html }}
						/>
					</React.Fragment>
				),
			)}
		</pre>
	);
}
