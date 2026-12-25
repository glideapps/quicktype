import classNames from "classnames";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import type { IconColor } from "../iconColors";
import { Icon, type IconName } from "./icons";

type ButtonProps = {
	icon?: IconName;
	iconColor?: IconColor;
	text?: ReactNode;
	minimal?: boolean;
	fill?: boolean;
	children?: ReactNode;
} & ButtonHTMLAttributes<HTMLButtonElement>;

export function Button({
	icon,
	iconColor,
	text,
	minimal,
	fill,
	className,
	children,
	type = "button",
	...props
}: ButtonProps) {
	return (
		<button
			type={type}
			className={classNames(
				"qt-btn",
				minimal && "qt-btn-minimal",
				fill && "qt-btn-fill",
				className,
			)}
			{...props}
		>
			<Icon icon={icon} color={iconColor} />
			{text || children ? (
				<span className="qt-btn-label">
					{text}
					{children}
				</span>
			) : null}
		</button>
	);
}
