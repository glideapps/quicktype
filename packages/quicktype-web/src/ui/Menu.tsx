import * as PopoverPrimitive from "@radix-ui/react-popover";
import classNames from "classnames";
import type { ReactNode } from "react";

import { Icon, type IconName } from "./icons";

export function Menu({
	children,
	className,
}: {
	children: ReactNode;
	className?: string;
}) {
	return <div className={classNames("qt-menu", className)}>{children}</div>;
}

/// A choice in a menu shown inside a Popover. Picking it closes the popover.
export function MenuItem({
	text,
	icon,
	disabled,
	onClick,
}: {
	text: ReactNode;
	icon?: IconName;
	disabled?: boolean;
	onClick?: () => void;
}) {
	if (disabled) {
		return <div className="qt-menu-heading">{text}</div>;
	}
	return (
		<PopoverPrimitive.Close asChild>
			<button type="button" className="qt-menu-item" onClick={onClick}>
				<Icon icon={icon} size={14} />
				{text}
			</button>
		</PopoverPrimitive.Close>
	);
}
