import classNames from "classnames";

import "../styles/PaneSwitch.css";

type Pane = "input" | "output";

const PANES: { value: Pane; label: string }[] = [
	{ value: "input", label: "input" },
	{ value: "output", label: "output" },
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
	return (
		<div className="pane-switch" role="tablist" aria-label="Pane">
			<div className="pane-switch-control">
				{PANES.map((pane) => (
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
