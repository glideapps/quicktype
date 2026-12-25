import * as React from "react";
import type { Store, Unsubscribe } from "redux";
import * as _ from "lodash";
import classNames from "classnames";
import {
	Checkbox,
	Select,
	Tab,
	TabList,
	TabPanel,
	Tabs,
} from "../../ui";

import {
	languageNamed,
	type TargetLanguage,
	type OptionDefinition,
	type InferenceFlagName,
	inferenceFlagsObject,
} from "quicktype-core";

import {
	inferenceText,
	plainText,
	textForOption,
	type OptionText,
} from "../../optionText";
import * as analytics from "../../analytics";
import { canTrace } from "../../threads";
import { defined } from "../../util";
import type { RootState, OptionsPadState, LanguageOptions } from "../../types";
import {
	setLanguageOptions,
	setInferenceFlags,
	setShowThreads,
} from "../../actions";

import "./styles.css";
import { SourceType } from "../../quicktype";

interface OptionsPadProps {
	className?: string;
	store: Store<RootState>;
}

/// Shows the parts of the text in `backticks` as code.
const TextWithCode = ({ text }: { text: string }) =>
	text
		.split("`")
		.map((part, i) =>
			i % 2 === 1 ? <code key={`${i}-${part}`}>{part}</code> : part,
		);

interface BooleanOptionProps {
	text: OptionText;
	checked: boolean;
	disabled?: boolean;
	toggle(checked: boolean): void;
}

const BooleanOption = ({
	text,
	checked,
	toggle,
	disabled,
}: BooleanOptionProps) => (
	<Checkbox
		checked={checked}
		onCheckedChange={toggle}
		disabled={disabled}
		label={<TextWithCode text={text.label} />}
		help={text.help ? <TextWithCode text={text.help} /> : undefined}
	/>
);

/// A text field or dropdown under its label.
const Field = ({
	text,
	children,
}: {
	text: OptionText;
	children: React.ReactNode;
}) => (
	<label className="qt-label">
		<TextWithCode text={text.label} />
		{text.help ? (
			<span className="option-help">
				<TextWithCode text={text.help} />
			</span>
		) : null}
		{children}
	</label>
);

const OptionGroup = ({
	title,
	children,
}: {
	title: string;
	children: React.ReactNode;
}) => (
	<section className="option-group">
		<h2 className="option-group-title">{title}</h2>
		{children}
	</section>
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
		const text = textForOption(this.targetLanguage.name, def);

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
				<Field key={def.name} text={text}>
					<Select
						aria-label={plainText(text.label)}
						disabled={this.optionsDisabled}
						value={String(current)}
						onValueChange={(value) => this.setOption(def, value)}
						options={Object.keys(def.values ?? {}).map((key) => ({
							value: key,
							label: text.values?.[key] ?? enumOptionToLabel(key),
						}))}
					/>
				</Field>
			);
		}
		if (def.optionType === "string") {
			return (
				<Field key={def.name} text={text}>
					<input
						aria-label={plainText(text.label)}
						disabled={this.optionsDisabled}
						className="qt-input"
						type="text"
						dir="auto"
						value={rendererOptions[def.name]}
						onChange={(e) => {
							this.setOption(def, e.target.value || def.defaultValue);
						}}
					/>
				</Field>
			);
		}
		if (def.optionType === "boolean") {
			return (
				<BooleanOption
					key={def.name}
					text={text}
					disabled={this.optionsDisabled}
					checked={rendererOptions[def.name] || false}
					toggle={(checked) => this.setOption(def, checked)}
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
						text={{ label: "Make all properties optional" }}
						checked={this.languageOptions.allPropertiesOptional}
						toggle={(allPropertiesOptional) =>
							this.props.store.dispatch(
								setLanguageOptions(this.targetLanguage.displayName, {
									allPropertiesOptional,
								}),
							)
						}
					/>
				)}
			</div>
		);
	}

	otherOptionsTab(options: OptionDefinition[], isSchema: boolean) {
		const canShowThreads = canTrace(
			this.props.store.getState().sourcePad.sourceType,
		);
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
				(flag) => inferenceFlagsObject[flag].order,
			);

			inferenceOptions = flagNames.map((inferenceOption) => {
				return (
					<BooleanOption
						key={inferenceOption}
						disabled={this.optionsDisabled}
						text={inferenceText[inferenceOption]}
						checked={this.languageOptions[inferenceOption]}
						toggle={(value) => {
							const update: Partial<{ [F in InferenceFlagName]: boolean }> = {};
							update[inferenceOption] = value;
							this.props.store.dispatch(setInferenceFlags(update));
						}}
					/>
				);
			});
		}

		return (
			<div>
				{canShowThreads ? (
					<OptionGroup title="Display">
						<BooleanOption
							text={{
								label: "Show where types come from",
								help: "Connect each type to its JSON with a color, and say why it has its shape.",
							}}
							checked={this.storeState.showThreads ?? false}
							toggle={(showThreads) => {
								analytics.sendEvent(
									"OptionsPad",
									"threads",
									showThreads ? "on" : "off",
								);
								this.props.store.dispatch(setShowThreads(showThreads));
							}}
						/>
					</OptionGroup>
				) : null}
				{isSchema ? null : (
					<OptionGroup title="Reading JSON">{inferenceOptions}</OptionGroup>
				)}
				{options.length === 0 ? null : (
					<OptionGroup title={`More ${this.targetLanguage.displayName} options`}>
						{options.map(this.componentForOption)}
					</OptionGroup>
				)}
			</div>
		);
	}

	render() {
		const { sourceType } = this.props.store.getState().sourcePad;
		const isSchema = _.includes(
			[SourceType.Schema, SourceType.OpenAPI, SourceType.TypeScript],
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
