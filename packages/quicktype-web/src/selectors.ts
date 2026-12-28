import type { RootState } from "./types";

export const displayOptions = (state: RootState) => state.layout.displayOptions;
export const userState = (state: RootState) => state.userState;
export const language = (state: RootState) => state.optionsPad.language;
export const sourceType = (state: RootState) => state.sourcePad.sourceType;

export const showThreads = (state: RootState) =>
	state.optionsPad.showThreads ?? false;
