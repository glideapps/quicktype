import type { Ace } from "ace-builds";
import * as React from "react";

import {
	hasRibbon,
	type RowRun,
	rowRuns,
	rowsMatch,
	threadRuns,
	type ThreadView,
} from "../threads";

import "../styles/Threads.css";

export const RIBBONS_WIDTH = 80;

/// The height of the end of a ribbon that leads off the screen
const PINCHED = 3;
const MAX_LABELS = 5;

interface Ribbon {
	key: string;
	className: string;
	path: string;
}

/// Says where a type is that a ribbon leads to, when it is off the screen.
interface Label {
	thread: number;
	isAbove: boolean;
}

interface Drawing {
	ribbons: Ribbon[];
	labels: Label[];
	/// From the right edge of the ribbons to that of the output
	outputWidth: number;
}

interface Extent {
	top: number;
	bottom: number;
}

function clampTo(pane: Extent, { top, bottom }: Extent) {
	const isAbove = bottom <= pane.top;
	const isBelow = top >= pane.bottom;
	if (isAbove) {
		return { top: pane.top, bottom: pane.top + PINCHED, isAbove, isBelow };
	}
	if (isBelow) {
		const { bottom: end } = pane;
		return { top: end - PINCHED, bottom: end, isAbove, isBelow };
	}
	return {
		top: Math.max(top, pane.top),
		bottom: Math.min(bottom, pane.bottom),
		isAbove,
		isBelow,
	};
}

function draw(
	root: HTMLElement,
	editor: Ace.Editor,
	view: ThreadView,
	place: { source: number; sample: number },
): Drawing | undefined {
	const outputPane = root.parentElement?.querySelector(".output-scroll");
	const box = root.getBoundingClientRect();
	if (!outputPane || box.width === 0) return undefined;

	if (!rowsMatch(view, place, editor.session.getLength())) return undefined;

	const outputBox = outputPane.getBoundingClientRect();
	const editorBox = editor.container.getBoundingClientRect();
	const inPane = ({ top, bottom }: Extent) => ({
		top: top - box.top,
		bottom: bottom - box.top,
	});
	const input = inPane(editorBox);
	const output = inPane(outputBox);
	const { lineHeight } = editor.renderer;
	const firstRowTop =
		editor.renderer.textToScreenCoordinates(0, 0).pageY -
		window.scrollY -
		box.top;

	const { source, sample } = place;
	const { threads, focus, oneAtATime } = view;
	let runs: RowRun[] = rowRuns(threads, source, sample);
	if (oneAtATime) runs = [];
	else runs = runs.filter(({ thread }) => hasRibbon(view, thread));
	if (
		focus !== undefined &&
		(oneAtATime || !runs.some(({ thread }) => thread === focus))
	) {
		runs = [...runs, ...threadRuns(threads, focus, source, sample)];
	}

	const ends = new Map<number, ReturnType<typeof clampTo>>();
	const ribbons: Ribbon[] = [];
	const labels: Label[] = [];
	const middle = box.width / 2;
	for (const { thread, firstRow, lastRow } of runs) {
		const start = clampTo(input, {
			top: firstRowTop + firstRow * lineHeight,
			bottom: firstRowTop + (lastRow + 1) * lineHeight,
		});
		if (start.isAbove || start.isBelow) continue;

		let end = ends.get(thread);
		if (end === undefined) {
			const code = outputPane.querySelector(`[data-thread="${thread}"]`);
			if (code === null) continue;
			end = clampTo(output, inPane(code.getBoundingClientRect()));
			ends.set(thread, end);
			if (end.isAbove || end.isBelow) {
				labels.push({ thread, isAbove: end.isAbove });
			}
		}

		const { width } = box;
		const { color, isWhole } = threads[thread];
		const tone = focus === thread && !oneAtATime ? "strong" : "tint";
		ribbons.push({
			key: `${thread}/${firstRow}`,
			className: `${isWhole ? "thread-whole" : `thread-${color}`} thread-ribbon-${tone}`,
			path: [
				`M0 ${start.top}`,
				`C${middle} ${start.top} ${middle} ${end.top} ${width} ${end.top}`,
				`L${width} ${end.bottom}`,
				`C${middle} ${end.bottom} ${middle} ${start.bottom} 0 ${start.bottom}Z`,
			].join(""),
		});
	}
	return {
		ribbons,
		labels: labels.slice(0, MAX_LABELS),
		outputWidth: outputBox.right - box.right,
	};
}

/// Draws a ribbon from each part of the JSON to the type that it became.
export default function ThreadRibbons({
	editor,
	view,
	source,
	sample,
	onReveal,
}: {
	editor: Ace.Editor | undefined;
	/// Without it, there is only the space for the ribbons, so that the panes
	/// stay where they are.
	view: ThreadView | undefined;
	source: number;
	sample: number;
	onReveal(thread: number): void;
}) {
	const root = React.useRef<HTMLDivElement>(null);
	const [drawing, setDrawing] = React.useState<Drawing>();

	React.useLayoutEffect(() => {
		const element = root.current;
		if (element === null || editor === undefined || view === undefined) {
			setDrawing(undefined);
			return;
		}
		let frame = 0;
		const update = () => {
			frame = 0;
			setDrawing(draw(element, editor, view, { source, sample }));
		};
		const schedule = () => {
			if (frame === 0) frame = requestAnimationFrame(update);
		};
		update();

		// Scroll events don't bubble, but they can be captured
		const main = element.parentElement;
		main?.addEventListener("scroll", schedule, {
			capture: true,
			passive: true,
		});
		// Ace renders after it gets a new size or text
		editor.renderer.on("afterRender", schedule);
		const observer = new ResizeObserver(schedule);
		observer.observe(element);
		observer.observe(editor.container);
		const output = main?.querySelector(".output-scroll");
		if (output) observer.observe(output);
		return () => {
			cancelAnimationFrame(frame);
			main?.removeEventListener("scroll", schedule, { capture: true });
			editor.renderer.off("afterRender", schedule);
			observer.disconnect();
		};
	}, [editor, view, source, sample]);

	const labels = (isAbove: boolean) => (
		<div className={isAbove ? "thread-labels" : "thread-labels at-bottom"}>
			{drawing?.labels
				.filter((label) => label.isAbove === isAbove)
				.map(({ thread }) => {
					const { name, nameLine, color, isWhole } = view?.threads[
						thread
					] ?? { name: "", nameLine: 0, color: 0, isWhole: true };
					return (
						<button
							key={thread}
							type="button"
							className={`thread-label ${isWhole ? "thread-whole" : `thread-${color}`}`}
							onClick={() => onReveal(thread)}
						>
							{name}, line {nameLine + 1}
						</button>
					);
				})}
		</div>
	);

	return (
		<div className="thread-ribbons" ref={root}>
			<svg aria-hidden="true">
				{drawing?.ribbons.map(({ key, className, path }) => (
					<path key={key} className={className} d={path} />
				))}
			</svg>
			<div
				className="thread-label-area"
				style={{ width: drawing?.outputWidth }}
			>
				{labels(true)}
				{labels(false)}
			</div>
		</div>
	);
}
