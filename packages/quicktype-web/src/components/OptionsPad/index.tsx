import * as React from "react";
import type { Store, Unsubscribe } from "redux";
import * as _ from "lodash";
import classNames from "classnames";
import {
	Button,
	Icon,
	Select,
	Switch,
	Tab,
	TabList,
	TabPanel,
	Tabs,
	Tooltip,
} from "../../ui";

import {
	languageNamed,
	type TargetLanguage,
	type OptionDefinition,
	type InferenceFlagName,
	inferenceFlagsObject,
} from "quicktype-core";

import { defined } from "../../util";
import type { RootState, OptionsPadState, LanguageOptions } from "../../types";
import {
	setLanguageOptions,
	setInferenceFlags,
	setLayout,
} from "../../actions";

import "./styles.css";
import { SourceType } from "../../quicktype";

interface OptionsPadProps {
	className?: string;
	store: Store<RootState>;
}

interface BooleanOptionProps {
	tip: React.ReactElement;
	checked: boolean;
	disabled?: boolean;
	label: string;
	toggle(checked: boolean): void;
}

const BooleanOption = ({
	tip,
	label,
	checked,
	toggle,
	disabled,
}: BooleanOptionProps) => (
	<Switch
		checked={checked}
		onCheckedChange={toggle}
		disabled={disabled === undefined ? false : disabled}
		label={
			<Tooltip content={tip}>
				<span className="qt-switch-label">
					{label}
					<Icon icon="help" className="help-icon" />
				</span>
			</Tooltip>
		}
	/>
);

class OptionsPad extends React.Component<OptionsPadProps, OptionsPadState> {
	unsubscribe!: Unsubscribe;

	constructor(props: OptionsPadProps) {
		super(props);
	}

	componentDidMount() {
		this.unsubscribe = this.props.store.subscribe(() => {
			this.forceUpdate();
		});
	}

	componentWillUnmount() {
		this.unsubscribe();
	}

	get targetLanguage(): TargetLanguage {
		return defined(languageNamed(this.storeState.language));
	}

	get storeState(): OptionsPadState {
		return this.props.store.getState().optionsPad;
	}

	get languageOptions(): LanguageOptions {
		const state = this.storeState;
		return state.options[state.language];
	}

	get optionsDisabled(): boolean {
		return false;
	}

	setOption<T>(def: OptionDefinition, value: T) {
		this.props.store.dispatch(
			setLanguageOptions(this.storeState.language, {
				rendererOptions: { [def.name]: value },
			}),
		);
	}

	componentForOption = (def: OptionDefinition) => {
		const { rendererOptions } = this.languageOptions;

		function enumOptionToLabel(option: string) {
			if (!Number.isNaN(Number.parseFloat(option))) {
				// Leave numbers untouched (e.g. "4.1" for Swift version)
				return option;
			}
			return _.startCase(option);
		}

		// Enum options
		if (def.optionType === "enum") {
			const current =
				rendererOptions[def.name] ?? Object.keys(def.values ?? {})[0] ?? "";
			return (
				<label className="qt-label" key={def.name}>
					{def.description}
					<Select
						disabled={this.optionsDisabled}
						value={String(current)}
						onValueChange={(value) => this.setOption(def, value)}
						options={Object.keys(def.values ?? {}).map((key) => ({
							value: key,
							label: enumOptionToLabel(key),
						}))}
					/>
				</label>
			);
		}
		if (def.optionType === "string") {
			return (
				<label className="qt-label" key={def.name}>
					{def.description}
					<input
						disabled={this.optionsDisabled}
						className="qt-input"
						type="text"
						placeholder={def.description}
						dir="auto"
						value={rendererOptions[def.name]}
						onChange={(e) => {
							this.setOption(def, e.target.value || def.defaultValue);
						}}
					/>
				</label>
			);
		}
		if (def.optionType === "boolean") {
			return (
				<Switch
					key={def.name}
					disabled={this.optionsDisabled}
					checked={rendererOptions[def.name] || false}
					onCheckedChange={(checked) => this.setOption(def, checked)}
					label={def.description}
				/>
			);
		}
		return null;
	};

	languageOptionsTab(
		options: OptionDefinition[],
		isSchema: boolean,
	): React.ReactElement {
		return (
			<div>
				{options.map(this.componentForOption)}

				{isSchema ? null : (
					<BooleanOption
						key={"allOptional"}
						disabled={this.optionsDisabled}
						label="Make all properties optional"
						checked={this.languageOptions.allPropertiesOptional}
						toggle={(allPropertiesOptional) =>
							this.props.store.dispatch(
								setLanguageOptions(this.targetLanguage.displayName, {
									allPropertiesOptional,
								}),
							)
						}
						tip={<span>Make all properties of every type optional.</span>}
					/>
				)}
			</div>
		);
	}

	otherOptionsTab(options: OptionDefinition[], isSchema: boolean) {
		let inferenceOptions: React.ReactNode;
		if (!isSchema) {
			const suppportsIntegerAndBooleanInference =
				["csharp", "cs", "python"].indexOf(this.storeState.language) !== -1;
			let flagNames: InferenceFlagName[] = [];
			for (const flag of Object.keys(
				inferenceFlagsObject,
			) as InferenceFlagName[]) {
				if (
					!suppportsIntegerAndBooleanInference &&
					(flag === "inferIntegerStrings" || flag === "inferBooleanStrings")
				) {
					continue;
				}
				flagNames.push(flag);
			}
			flagNames = _.sortBy(
				flagNames,
				(flag) => inferenceFlagsObject[flag].description,
			);

			inferenceOptions = flagNames.map((inferenceOption) => {
				const explanationLines =
					inferenceFlagsObject[inferenceOption].explanation.split("\n");
				const explanationNodes: React.ReactNode[] = [];
				explanationLines.forEach((line, i) => {
					if (explanationNodes.length > 0) {
						// biome-ignore lint/suspicious/noArrayIndexKey:
						explanationNodes.push(<br key={i} />);
					}
					explanationNodes.push(line);
				});

				return (
					<BooleanOption
						key={inferenceOption}
						disabled={this.optionsDisabled}
						label={inferenceFlagsObject[inferenceOption].description}
						checked={this.languageOptions[inferenceOption]}
						toggle={(value) => {
							const update: Partial<{ [F in InferenceFlagName]: boolean }> = {};
							update[inferenceOption] = value;
							this.props.store.dispatch(setInferenceFlags(update));
						}}
						tip={<span>{explanationNodes}</span>}
					/>
				);
			});
		}

		return (
			<div>
				{options.length === 0 ? null : options.map(this.componentForOption)}
				{isSchema ? null : inferenceOptions}
			</div>
		);
	}

	render() {
		const { sourceType } = this.props.store.getState().sourcePad;
		const isSchema = _.includes(
			[SourceType.Schema, SourceType.TypeScript],
			sourceType,
		);

		const options = _.chain(this.targetLanguage.optionDefinitions)
			.sortBy((o) => o.optionType === "boolean")
			.groupBy((o) => o.kind)
			.value();

		options.primary = options.primary || [];
		options.secondary = options.secondary || [];

		return (
			<div className={classNames("instruments", this.props.className)}>
				{/* Only shown on narrow screens, where the panel is a bottom sheet */}
				<div className="instruments-header">
					<span className="instruments-title">Options</span>
					<Button
						minimal={true}
						icon="close"
						aria-label="Close options"
						onClick={() =>
							this.props.store.dispatch(setLayout({ displayOptions: false }))
						}
					/>
				</div>
				<Tabs defaultValue="language">
					<TabList>
						<Tab value="language">Language</Tab>
						{isSchema && options.secondary.length === 0 ? null : (
							<Tab value="other">Other</Tab>
						)}
					</TabList>
					<TabPanel value="language">
						{this.languageOptionsTab(options.primary, isSchema)}
					</TabPanel>
					{isSchema && options.secondary.length === 0 ? null : (
						<TabPanel value="other">
							{this.otherOptionsTab(options.secondary, isSchema)}
						</TabPanel>
					)}
				</Tabs>
			</div>
		);
	}
}

export default OptionsPad;
