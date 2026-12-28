import * as TabsPrimitive from "@radix-ui/react-tabs";
import type { ReactNode } from "react";

export function Tabs({
	defaultValue,
	children,
}: {
	defaultValue: string;
	children: ReactNode;
}) {
	return (
		<TabsPrimitive.Root className="qt-tabs" defaultValue={defaultValue}>
			{children}
		</TabsPrimitive.Root>
	);
}

export function TabList({ children }: { children: ReactNode }) {
	return <TabsPrimitive.List className="qt-tab-list">{children}</TabsPrimitive.List>;
}

export function Tab({ value, children }: { value: string; children: ReactNode }) {
	return (
		<TabsPrimitive.Trigger className="qt-tab" value={value}>
			{children}
		</TabsPrimitive.Trigger>
	);
}

export function TabPanel({
	value,
	children,
}: {
	value: string;
	children: ReactNode;
}) {
	return (
		<TabsPrimitive.Content className="qt-tab-panel" value={value}>
			{children}
		</TabsPrimitive.Content>
	);
}
