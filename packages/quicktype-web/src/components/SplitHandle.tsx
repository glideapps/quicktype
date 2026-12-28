import classNames from "classnames";
import * as React from "react";

import "../styles/SplitHandle.css";

interface SplitHandleProps {
	value: number;
	min: number;
	max: number;
	defaultValue: number;
	/// When true the resized pane is to the right of the handle, so moving
	/// the handle left makes the pane wider.
	inverted?: boolean;
	onChange(value: number): void;
	onDraggingChange?(dragging: boolean): void;
	"aria-label"?: string;
}

const KEY_STEP = 16;
const KEY_STEP_LARGE = 64;

export default function SplitHandle({
	value,
	min,
	max,
	defaultValue,
	inverted = false,
	onChange,
	onDraggingChange,
	"aria-label": ariaLabel = "Resize pane",
}: SplitHandleProps) {
	const [dragging, setDragging] = React.useState(false);
	const dragStart = React.useRef<{ x: number; value: number } | undefined>(
		undefined,
	);
	const direction = inverted ? -1 : 1;

	const clamp = React.useCallback(
		(next: number) => Math.round(Math.min(max, Math.max(min, next))),
		[min, max],
	);

	const setDraggingState = (next: boolean) => {
		setDragging(next);
		onDraggingChange?.(next);
	};

	const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) {
			return;
		}
		// preventDefault stops text selection in the panes during the drag,
		// but it also suppresses the click-to-focus, so focus explicitly.
		e.preventDefault();
		e.currentTarget.focus();
		e.currentTarget.setPointerCapture(e.pointerId);
		dragStart.current = { x: e.clientX, value };
		setDraggingState(true);
	};

	const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
		const start = dragStart.current;
		if (start === undefined) {
			return;
		}
		onChange(clamp(start.value + direction * (e.clientX - start.x)));
	};

	const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
		if (dragStart.current === undefined) {
			return;
		}
		dragStart.current = undefined;
		if (e.currentTarget.hasPointerCapture(e.pointerId)) {
			e.currentTarget.releasePointerCapture(e.pointerId);
		}
		// Drop focus so the handle doesn't stay highlighted after a mouse
		// drag; keyboard users still reach it via Tab.
		e.currentTarget.blur();
		setDraggingState(false);
	};

	const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
		const step = e.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
		let next: number | undefined;
		switch (e.key) {
			case "ArrowLeft":
				next = value - direction * step;
				break;
			case "ArrowRight":
				next = value + direction * step;
				break;
			case "Home":
				next = inverted ? max : min;
				break;
			case "End":
				next = inverted ? min : max;
				break;
			case "Enter":
				next = defaultValue;
				break;
			default:
				return;
		}
		e.preventDefault();
		onChange(clamp(next));
	};

	return (
		<div
			role="separator"
			aria-orientation="vertical"
			aria-label={ariaLabel}
			aria-valuenow={value}
			aria-valuemin={min}
			aria-valuemax={max}
			tabIndex={0}
			title="Drag to resize, double-click to reset"
			className={classNames("split-handle", { dragging })}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={endDrag}
			onPointerCancel={endDrag}
			onLostPointerCapture={endDrag}
			onDoubleClick={() => onChange(clamp(defaultValue))}
			onKeyDown={onKeyDown}
		>
			<div className="split-handle-bar" />
		</div>
	);
}
