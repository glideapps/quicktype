import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import type { ReactNode } from "react";

export function TooltipProvider({ children }: { children: ReactNode }) {
	return (
		<TooltipPrimitive.Provider delayDuration={500}>
			{children}
		</TooltipPrimitive.Provider>
	);
}

export function Tooltip({
	content,
	children,
}: {
	content: ReactNode;
	children: ReactNode;
}) {
	return (
		<TooltipPrimitive.Root>
			<TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
			<TooltipPrimitive.Portal>
				<TooltipPrimitive.Content
					className="qt-tooltip"
					side="left"
					sideOffset={8}
				>
					{content}
					<TooltipPrimitive.Arrow className="qt-tooltip-arrow" />
				</TooltipPrimitive.Content>
			</TooltipPrimitive.Portal>
		</TooltipPrimitive.Root>
	);
}
