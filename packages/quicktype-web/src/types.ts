import type { Options, InferenceFlags, LanguageName } from "quicktype-core";

import type { Source, SourceType } from "./quicktype";

export interface RootState {
	userState: UserState;
	optionsPad: OptionsPadState;
	sourcePad: SourcePadState;
	layout: LayoutState;
}

export type LayoutState = {
	displayOptions: boolean;
};

export type GenerateRequest = {
	receipt: number;
	options: Partial<Options>;
	sourceType: SourceType;
	sources: Source[];
};

export type OptionsPadState = {
	language: LanguageName;
	options: Record<string, LanguageOptions>; // should be LanguageName as key
	/// Whether to show which part of the JSON became which type. Off by default.
	showThreads?: boolean;
};

export type LanguageOptions = InferenceFlags & {
	allPropertiesOptional: boolean;
	rendererOptions: Record<string, any>;
};

export interface SourcePadState {
	sample: string;
	sources: Source[];
	sourceType: SourceType;
	selectedNode: number;
	expandedNodes: number[];
	leadingComments?: string[];
}

export type UserState = BaseUserState;

export type BaseUserState = {
	visits: number;
	copies: number;
};
