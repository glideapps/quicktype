import { createRoot, type Root } from "react-dom/client";
import { useSyncExternalStore } from "react";
import type { ReactNode } from "react";

import { lowercase } from "../lowercase";
import { Icon, type IconName } from "./icons";
import { Intent } from "./intent";

export type ToastProps = {
	message: ReactNode;
	intent?: Intent;
	icon?: IconName;
	timeout?: number;
	className?: string;
};

type ToastRecord = ToastProps & { key: string };

const toasts = new Map<string, ToastRecord>();
const timeouts = new Map<string, number>();
const listeners = new Set<() => void>();
let cached: ToastRecord[] = [];
let nextId = 0;
let root: Root | undefined;

function emit() {
	cached = Array.from(toasts.values());
	for (const listener of listeners) {
		listener();
	}
}

function snapshot() {
	return cached;
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

function mount() {
	if (root !== undefined) {
		return;
	}
	const host = document.createElement("div");
	host.id = "qt-toaster-host";
	document.body.appendChild(host);
	root = createRoot(host);
	root.render(<ToastViewport />);
}

function ToastViewport() {
	const items = useSyncExternalStore(subscribe, snapshot, snapshot);
	return (
		<div className="qt-toaster" aria-live="polite">
			{items.map((toast) => (
				<div
					key={toast.key}
					className={`qt-toast qt-toast-${toast.intent ?? Intent.NONE} ${toast.className ?? ""}`}
				>
					<Icon icon={toast.icon} />
					<div className="qt-toast-message">
						{typeof toast.message === "string"
							? lowercase(toast.message)
							: toast.message}
					</div>
				</div>
			))}
		</div>
	);
}

export const Toaster = {
	show(props: ToastProps, key?: string): string {
		mount();
		const toastKey = key ?? `toast-${nextId++}`;
		const existing = timeouts.get(toastKey);
		if (existing !== undefined) {
			window.clearTimeout(existing);
			timeouts.delete(toastKey);
		}
		toasts.set(toastKey, { ...props, key: toastKey });
		if (props.timeout && props.timeout > 0) {
			timeouts.set(
				toastKey,
				window.setTimeout(() => {
					Toaster.dismiss(toastKey);
				}, props.timeout),
			);
		}
		emit();
		return toastKey;
	},
	dismiss(key: string) {
		const existing = timeouts.get(key);
		if (existing !== undefined) {
			window.clearTimeout(existing);
			timeouts.delete(key);
		}
		toasts.delete(key);
		emit();
	},
	clear() {
		for (const timeout of timeouts.values()) {
			window.clearTimeout(timeout);
		}
		timeouts.clear();
		toasts.clear();
		emit();
	},
};

export default Toaster;
