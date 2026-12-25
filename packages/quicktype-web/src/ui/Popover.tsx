import * as PopoverPrimitive from "@radix-ui/react-popover";
import classNames from "classnames";
import type { ReactNode } from "react";

export function Popover({
	content,
	children,
	className,
	align = "end",
}: {
	content: ReactNode;
	children: ReactNode;
	className?: string;
	align?: "start" | "center" | "end";
}) {
	return (
		<PopoverPrimitive.Root>
			<PopoverPrimitive.Trigger asChild>
				<span className={classNames("qt-popover-trigger", className)}>
					{children}
				</span>
			</PopoverPrimitive.Trigger>
			<PopoverPrimitive.Portal>
				<PopoverPrimitive.Content
					className="qt-popover"
					align={align}
					side="bottom"
					sideOffset={6}
				>
					{content}
				</PopoverPrimitive.Content>
			</PopoverPrimitive.Portal>
		</PopoverPrimitive.Root>
	);
}
