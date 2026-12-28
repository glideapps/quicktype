import classNames from "classnames";
import { type ReactNode, useId } from "react";

import { Icon } from "./icons";

export function Checkbox({
	checked,
	onCheckedChange,
	disabled,
	label,
	help,
	className,
}: {
	checked: boolean;
	onCheckedChange: (checked: boolean) => void;
	disabled?: boolean;
	label: ReactNode;
	/// Explains the label on a quieter line below it.
	help?: ReactNode;
	className?: string;
}) {
	const id = useId();
	return (
		<label className={classNames("qt-checkbox", className)}>
			<span className="qt-checkbox-box">
				<input
					type="checkbox"
					className="qt-checkbox-input"
					checked={checked}
					disabled={disabled}
					onChange={(e) => onCheckedChange(e.target.checked)}
					aria-labelledby={`${id}-label`}
					aria-describedby={help ? `${id}-help` : undefined}
				/>
				<Icon icon="tick" size={12} className="qt-checkbox-tick" />
			</span>
			<span className="qt-checkbox-text">
				<span id={`${id}-label`}>{label}</span>
				{help ? (
					<span id={`${id}-help`} className="qt-checkbox-help">
						{help}
					</span>
				) : null}
			</span>
		</label>
	);
}
