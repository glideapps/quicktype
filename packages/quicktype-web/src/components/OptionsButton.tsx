import { useEffect, useState } from "react";
import { useDispatch, useSelector, useStore } from "react-redux";

import { Button, Popover } from "../ui";

import { setLayout } from "../actions";
import * as analytics from "../analytics";
import { tints } from "../iconColors";
import { isNarrowScreen } from "../layout";
import * as selector from "../selectors";
import type { RootState } from "../types";
import OptionsPad from "./OptionsPad";

function sendEvent(action: string, label?: string) {
	analytics.sendEvent("NavBar", action, label);
}

/// Opens the output language's options in a menu under the button. While the
/// options are docked as a panel, the button hides the panel instead. Narrow
/// screens have no room for a menu, so there it opens the bottom sheet.
export default function OptionsButton() {
	const store = useStore<RootState>();
	const dispatch = useDispatch();
	const panelOpen = useSelector(selector.displayOptions);
	const [menuOpen, setMenuOpen] = useState(false);

	// The menu isn't laid out for narrow screens
	useEffect(() => {
		if (!menuOpen) {
			return;
		}
		const closeOnNarrowScreen = () => {
			if (isNarrowScreen()) {
				setMenuOpen(false);
			}
		};
		window.addEventListener("resize", closeOnNarrowScreen);
		return () => window.removeEventListener("resize", closeOnNarrowScreen);
	}, [menuOpen]);

	const onOpenChange = (open: boolean) => {
		if (!open) {
			setMenuOpen(false);
			return;
		}
		sendEvent("options", panelOpen ? "off" : "on");
		if (panelOpen) {
			dispatch(setLayout({ displayOptions: false }));
		} else if (isNarrowScreen()) {
			dispatch(setLayout({ displayOptions: true }));
		} else {
			setMenuOpen(true);
		}
	};

	const expanded = menuOpen || panelOpen;

	return (
		<Popover
			open={menuOpen}
			onOpenChange={onOpenChange}
			align="start"
			className="options-menu"
			aria-label="Options"
			content={
				<>
					<OptionsPad store={store} />
					<div className="options-menu-footer">
						<Button
							minimal={true}
							onClick={() => {
								sendEvent("dock options");
								setMenuOpen(false);
								dispatch(setLayout({ displayOptions: true }));
							}}
						>
							Keep open as a panel
						</Button>
					</div>
				</>
			}
		>
			<Button
				minimal={true}
				icon="sliders"
				iconColor={tints.pink}
				aria-expanded={expanded}
				className={expanded ? "nav-options nav-active" : "nav-options"}
			>
				Options
			</Button>
		</Popover>
	);
}
