import classNames from "classnames";
import { connect } from "react-redux";

import { Button } from "../ui";

import * as analytics from "../analytics";
import { tints } from "../iconColors";
import type { SourceType } from "../quicktype";
import * as selector from "../selectors";
import * as signal from "../signals";
import type { RootState } from "../types";

function sendEvent(name: string, label?: string) {
	// The button used to live in the options panel; keep the category so
	// existing analytics reports stay continuous.
	analytics.sendEvent("OptionsPad", name, label);
}

type ActionProps = {
	sourceType: SourceType;
	minimal?: boolean;
	onClick: (sourceType: SourceType) => void;
};

function actionClassName(minimal: boolean | undefined) {
	return classNames("output-action", minimal ? undefined : "qt-btn-primary");
}

const DownloadButton = ({ sourceType, minimal, onClick }: ActionProps) => (
	<Button
		className={actionClassName(minimal)}
		minimal={minimal}
		icon="download"
		iconColor={minimal ? tints.blue : undefined}
		onClick={() => onClick(sourceType)}
	>
		Download Code
	</Button>
);

const ConnectedDownloadButton = connect(
	(state: RootState) => ({
		sourceType: selector.sourceType(state),
	}),
	() => ({
		onClick(sourceType: SourceType) {
			sendEvent("download", sourceType);
			signal.send("DownloadOutput");
		},
	}),
)(DownloadButton);

const CopyButton = ({ sourceType, minimal, onClick }: ActionProps) => (
	<Button
		className={actionClassName(minimal)}
		minimal={minimal}
		icon="copy"
		iconColor={minimal ? tints.blue : undefined}
		onClick={() => onClick(sourceType)}
	>
		Copy Code
	</Button>
);

const ConnectedCopyButton = connect(
	(state: RootState) => ({
		sourceType: selector.sourceType(state),
	}),
	() => ({
		onClick(sourceType: SourceType) {
			sendEvent("copy", sourceType);
			signal.send("CopyOutput");
		},
	}),
)(CopyButton);

/// Copies the output when it's a single file, downloads a zip otherwise.
export default function OutputActionButton({
	numberOfOutputFiles,
	minimal,
}: {
	numberOfOutputFiles: number;
	/// Ghost styling (no background) for toolbar placement.
	minimal?: boolean;
}) {
	return numberOfOutputFiles > 1 ? (
		<ConnectedDownloadButton minimal={minimal} />
	) : (
		<ConnectedCopyButton minimal={minimal} />
	);
}
