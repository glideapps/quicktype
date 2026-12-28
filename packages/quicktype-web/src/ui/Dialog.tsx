import classNames from "classnames";
import * as React from "react";
import { createPortal } from "react-dom";

import { Icon } from "./icons";

/// A modal built on the native <dialog> element: focus trapping, Escape to
/// close and the backdrop come for free, and it needs no extra dependency.
/// It is portaled to <body> so styles scoped to the opener (e.g. the nav
/// bar's button colors) don't leak into the dialog.
export function Dialog({
	open,
	onClose,
	title,
	children,
	className,
}: {
	open: boolean;
	onClose: () => void;
	title: React.ReactNode;
	children: React.ReactNode;
	className?: string;
}) {
	const ref = React.useRef<HTMLDialogElement>(null);
	const titleId = React.useId();

	React.useEffect(() => {
		const el = ref.current;
		if (el === null) {
			return;
		}
		if (open && !el.open) {
			el.showModal();
		} else if (!open && el.open) {
			el.close();
		}
	}, [open]);

	return createPortal(
		<dialog
			ref={ref}
			className={classNames("qt-dialog", className)}
			aria-labelledby={titleId}
			onClose={onClose}
			onClick={(e) => {
				// The <dialog> box itself only receives clicks on the backdrop
				// because the content lives in a padded child.
				if (e.target === e.currentTarget) {
					onClose();
				}
			}}
		>
			<div className="qt-dialog-body">
				<header className="qt-dialog-header">
					<h2 id={titleId} className="qt-dialog-title">
						{title}
					</h2>
					<button
						type="button"
						className="qt-btn qt-btn-minimal qt-dialog-close"
						aria-label="Close"
						onClick={onClose}
					>
						<Icon icon="close" />
					</button>
				</header>
				<div className="qt-dialog-content">{children}</div>
			</div>
		</dialog>,
		document.body,
	);
}
