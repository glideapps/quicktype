import classNames from "classnames";

import "../styles/PaneSwitch.css";

export type Pane = "input" | "output" | "options";

const PANES: { value: Pane; label: string }[] = [
	{ value: "input", label: "Input" },
	{ value: "output", label: "Output" },
	{ value: "options", label: "Options" },
];

/// Segmented control that picks which pane is visible in the single-pane
/// layout on narrow screens. Hidden by CSS on wide screens.
export default function PaneSwitch({
	value,
	onChange,
}: {
	value: Pane;
	onChange(pane: Pane): void;
}) {
	// Embedded pages don't offer the options
	const panes = embedded
		? PANES.filter((pane) => pane.value !== "options")
		: PANES;
	return (
		<div className="pane-switch" role="tablist" aria-label="Pane">
			<div className="pane-switch-control">
				{panes.map((pane) => (
					<button
						key={pane.value}
						type="button"
						role="tab"
						aria-selected={pane.value === value}
						className={classNames("pane-switch-option", {
							active: pane.value === value,
						})}
						onClick={() => onChange(pane.value)}
					>
						{pane.label}
					</button>
				))}
			</div>
		</div>
	);
}
