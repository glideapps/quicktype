import { useDispatch, useSelector } from "react-redux";

import { setShowThreads } from "../actions";
import * as analytics from "../analytics";
import { tints } from "../iconColors";
import * as selector from "../selectors";
import { canTrace } from "../threads";
import { Button } from "../ui";

const DESCRIPTION = "Show where types come from";

/// Turns the threads between the JSON and its types on and off. Hidden for
/// input that they can't show.
export default function ThreadsButton() {
	const dispatch = useDispatch();
	const isOn = useSelector(selector.showThreads);
	const sourceType = useSelector(selector.sourceType);

	if (!canTrace(sourceType)) {
		return null;
	}
	return (
		<Button
			icon="threads"
			iconColor={tints.pink}
			minimal={true}
			className={isOn ? "nav-threads nav-active" : "nav-threads"}
			aria-pressed={isOn}
			aria-label={DESCRIPTION}
			title={DESCRIPTION}
			onClick={() => {
				analytics.sendEvent("NavBar", "threads", isOn ? "off" : "on");
				dispatch(setShowThreads(!isOn));
			}}
		>
			Threads
		</Button>
	);
}
