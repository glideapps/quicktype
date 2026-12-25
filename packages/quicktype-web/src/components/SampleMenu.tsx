import { Menu, MenuItem } from "../ui";

import { sourceTypeColors } from "../iconColors";
import { samples, samplesForSourceType } from "../samples";
import type { SourceType } from "../quicktype";

interface Props {
	onPickSample(sample: string, type: SourceType): void;
}

export default function SampleMenu({ onPickSample }: Props) {
	return (
		<Menu>
			{samples.map(([sourceType]) =>
				sourceType === undefined ? null : (
					<div key={sourceType}>
						<MenuItem disabled={true} text={sourceType} />
						{(samplesForSourceType(sourceType) || []).map((sample) => (
							<MenuItem
								icon="document"
								iconColor={sourceTypeColors[sourceType]}
								key={sample}
								onClick={() => onPickSample(sample, sourceType)}
								text={sample}
							/>
						))}
					</div>
				),
			)}
		</Menu>
	);
}
