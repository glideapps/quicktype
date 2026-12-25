import { useState } from "react";

import { Button } from "../ui";

import * as analytics from "../analytics";
import ConnectAgentDialog from "./ConnectAgentDialog";

/// Floats over the input pane, across the split from the copy button.
export default function AgentsButton() {
	const [open, setOpen] = useState(false);

	return (
		<div className="source-overlay no-mobile">
			<Button
				icon="plug"
				title="Connect your agent to quicktype"
				onClick={() => {
					// The button used to live in the nav bar; keep the category so
					// existing analytics reports stay continuous.
					analytics.sendEvent("NavBar", "connect agent", "open");
					setOpen(true);
				}}
			>
				Agents
			</Button>
			<ConnectAgentDialog open={open} onClose={() => setOpen(false)} />
		</div>
	);
}
