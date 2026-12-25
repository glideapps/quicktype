import * as PopoverPrimitive from "@radix-ui/react-popover";
import classNames from "classnames";
import type { ReactElement, ReactNode } from "react";

export function Popover({
	content,
	children,
	className,
	align = "end",
	open,
	onOpenChange,
	"aria-label": ariaLabel,
}: {
	content: ReactNode;
	/// The button that opens the popover.
	children: ReactElement;
	/// Applies to the popover, not to the button.
	className?: string;
	align?: "start" | "center" | "end";
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	"aria-label"?: string;
}) {
	return (
		<PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
			<PopoverPrimitive.Trigger asChild>{children}</PopoverPrimitive.Trigger>
			<PopoverPrimitive.Portal>
				<PopoverPrimitive.Content
					className={classNames("qt-popover", className)}
					align={align}
					side="bottom"
					sideOffset={6}
					collisionPadding={12}
					aria-label={ariaLabel}
				>
					{content}
				</PopoverPrimitive.Content>
			</PopoverPrimitive.Portal>
		</PopoverPrimitive.Root>
	);
}
