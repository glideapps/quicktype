import * as SelectPrimitive from "@radix-ui/react-select";
import classNames from "classnames";
import { Fragment, type ReactNode } from "react";

import { Icon } from "./icons";

export type SelectOption = {
	value: string;
	label: string;
	/// Shown before the label, in the menu and in the trigger.
	icon?: ReactNode;
	/// Draws a line above this option.
	separatorBefore?: boolean;
};

export function Select({
	value,
	onValueChange,
	options,
	disabled,
	className,
	ghost,
	"aria-label": ariaLabel,
}: {
	value: string;
	onValueChange: (value: string) => void;
	options: SelectOption[];
	disabled?: boolean;
	className?: string;
	/// Borderless, inline-sized trigger for use in toolbars.
	ghost?: boolean;
	"aria-label"?: string;
}) {
	const selected = options.find((option) => option.value === value);

	return (
		<SelectPrimitive.Root
			value={value}
			onValueChange={onValueChange}
			disabled={disabled}
		>
			<SelectPrimitive.Trigger
				className={classNames(
					"qt-select-trigger",
					ghost && "qt-select-ghost",
					className,
				)}
				aria-label={ariaLabel}
			>
				{selected?.icon && (
					<span className="qt-select-value-icon">{selected.icon}</span>
				)}
				<span className="qt-select-value">
					{selected?.label ?? value}
				</span>
				<SelectPrimitive.Icon>
					<Icon icon="chevron-down" size={14} />
				</SelectPrimitive.Icon>
			</SelectPrimitive.Trigger>
			<SelectPrimitive.Portal>
				<SelectPrimitive.Content
					className="qt-select-content"
					position="popper"
					sideOffset={4}
				>
					<SelectPrimitive.Viewport>
						{options.map((option) => (
							<Fragment key={option.value}>
								{option.separatorBefore && (
									<SelectPrimitive.Separator className="qt-select-separator" />
								)}
								<SelectPrimitive.Item
									value={option.value}
									className="qt-select-item"
								>
									{option.icon && (
										<span className="qt-select-item-icon">
											{option.icon}
										</span>
									)}
									<SelectPrimitive.ItemText>
										{option.label}
									</SelectPrimitive.ItemText>
								</SelectPrimitive.Item>
							</Fragment>
						))}
					</SelectPrimitive.Viewport>
				</SelectPrimitive.Content>
			</SelectPrimitive.Portal>
		</SelectPrimitive.Root>
	);
}
