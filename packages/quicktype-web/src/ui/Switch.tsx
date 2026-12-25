import * as SwitchPrimitive from "@radix-ui/react-switch";
import classNames from "classnames";
import type { ReactNode } from "react";

export function Switch({
	checked,
	onCheckedChange,
	disabled,
	label,
	className,
}: {
	checked: boolean;
	onCheckedChange: (checked: boolean) => void;
	disabled?: boolean;
	label?: ReactNode;
	className?: string;
}) {
	return (
		<label className={classNames("qt-switch", className)}>
			<SwitchPrimitive.Root
				checked={checked}
				onCheckedChange={onCheckedChange}
				disabled={disabled}
				className="qt-switch-root"
			>
				<SwitchPrimitive.Thumb className="qt-switch-thumb" />
			</SwitchPrimitive.Root>
			{label ? <span className="qt-switch-label">{label}</span> : null}
		</label>
	);
}
