import type { AnyAction } from "redux";
import { merge } from "lodash";

import {
	languageNamed,
	defaultInferenceFlags,
	type InferenceFlags,
	type LanguageName,
} from "quicktype-core";

import { ActionType, setLanguage } from "../actions";
import { defined } from "../util";
import type { OptionsPadState, LanguageOptions } from "../types";

const customWebOptions: Partial<Record<LanguageName, Record<string, unknown>>> =
	{
		objc: {
			"extra-comments": true,
		},
		swift: {
			initializers: false,
		},
		rust: {
			density: "dense",
		},
	};

function defaultLanguageOptions(languageName: LanguageName): LanguageOptions {
	const language = defined(languageNamed(languageName));
	const options: Record<string, unknown> = {};
	for (const def of language.optionDefinitions) {
		options[def.name] = def.defaultValue;
	}
	return {
		...defaultInferenceFlags,
		allPropertiesOptional: false,
		rendererOptions: merge(options, customWebOptions[languageName] || {}),
	};
}

const defaultLanguage = "swift";

const defaultState: OptionsPadState = {
	language: defaultLanguage,
	options: { [defaultLanguage]: defaultLanguageOptions(defaultLanguage) },
};

export default function optionsPad(
	state: OptionsPadState = defaultState,
	action: AnyAction,
): OptionsPadState {
	switch (action.type) {
		case ActionType.SetLanguage:
			const language: LanguageName = action.payload;
			return {
				...state,
				language,
				options: {
					...state.options,
					[language]:
						state.options[language] || defaultLanguageOptions(language),
				},
			};

		case ActionType.SetLanguageOption:
			const newOptions: LanguageOptions = action.payload;
			const languageOptions = state.options[state.language];
			return {
				...state,
				options: {
					...state.options,
					[state.language]: {
						...languageOptions,
						...newOptions,
						rendererOptions: {
							...languageOptions.rendererOptions,
							...newOptions.rendererOptions,
						},
					},
				},
			};

		case ActionType.SetInferenceFlags:
			const inferenceOptions: InferenceFlags = action.payload;
			return {
				...state,
				options: {
					...state.options,
					[state.language]: {
						...state.options[state.language],
						...inferenceOptions,
					},
				},
			};

		case ActionType.SetShowThreads:
			return { ...state, showThreads: action.payload };

		default:
			// TODO how to we handle initialization specifically?
			// We modified OptionsPadState to include `options`
			if (state.options[state.language] === undefined) {
				return optionsPad(state, setLanguage(state.language));
			}
			return state;
	}
}
