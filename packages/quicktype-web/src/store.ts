import { createStore, type Store } from "redux";
import { throttle } from "lodash";
import { languageNamed } from "quicktype-core";

import * as query from "./query";
import { migrateOptionsPadState, normalizeLanguageName } from "./languageName";
import type { RootState } from "./types";
import {
	setLanguage,
	setLanguageOptions,
	setShowThreads,
	setSourceState,
} from "./actions";
import { rootState } from "./reducers/RootState";

const stateKey = "state";

const overrideLanguage = (() => {
	function referredBy(host: string) {
		return document.referrer.indexOf(host) !== -1;
	}

	if (referredBy("json2csharp")) {
		// document.referrer is actually "quicktype.io?r=json2csharp..." (the link)
		// rather than "json2csharp.com"
		return "csharp";
	}

	// Override stored language with query string
	const queryLanguageName = query.get<string>("l", "lang", "language");
	return normalizeLanguageName(queryLanguageName);
})();

const overrideSample = query.get<string>("s", "sample");
// "threads" is the old name, which people have shared
const overrideThreads = query.get<string>("trace", "threads");

function isTrue(value: string): boolean {
	return ["true", "yes", "1"].includes(value);
}

function loadState(): RootState | undefined {
	try {
		const serializedState = localStorage.getItem(stateKey);
		if (serializedState === null) {
			return undefined;
		}
		const state = JSON.parse(serializedState);
		if (typeof state !== "object" || state === null) {
			return undefined;
		}
		// Every visit starts with the default layout. Otherwise the options
		// panel, once hidden, would stay hidden.
		delete state.layout;
		// Migrate language names persisted by older versions of the app
		// (display names like "C#"), which languageNamed() now rejects.
		const optionsPad = migrateOptionsPadState(state.optionsPad);
		if (optionsPad === undefined) {
			delete state.optionsPad;
		} else {
			state.optionsPad = optionsPad;
		}
		return state;
	} catch (err) {
		console.error("Cannot load state", err);
		return undefined;
	}
}

function saveState(state: RootState | undefined) {
	try {
		const serializedState = JSON.stringify(state);
		localStorage.setItem(stateKey, serializedState);
	} catch (err) {
		console.error("Cannot save state", err);
	}
}

function loadLanguageOptionsFromQuery(store: Store<RootState>) {
	const languageName = normalizeLanguageName(
		store.getState().optionsPad.language,
	);
	const language =
		languageName === undefined ? undefined : languageNamed(languageName);
	if (language !== undefined) {
		for (const option of language.optionDefinitions) {
			const overrideOption = query.get<string>(option.name);

			if (overrideOption === undefined) {
				continue;
			}

			let value: string | boolean;
			if (option.optionType === "boolean") {
				value = isTrue(overrideOption);
			} else if (option.optionType === "enum") {
				if (option.values?.[overrideOption]) {
					continue;
				}
				value = overrideOption;
			} else {
				continue;
			}

			store.dispatch(
				setLanguageOptions(language.displayName, {
					rendererOptions: { [option.name]: value },
				}),
			);
		}
	}
}

export function configureStore(initialState: Partial<RootState> = {}) {
	const state = { ...loadState(), ...initialState };
	const store = createStore(rootState, state as RootState);

	if (overrideLanguage !== undefined) {
		store.dispatch(setLanguage(overrideLanguage));
	}

	if (overrideSample !== undefined) {
		store.dispatch(setSourceState({ sample: overrideSample }));
	}

	loadLanguageOptionsFromQuery(store);

	if (overrideThreads !== undefined) {
		store.dispatch(setShowThreads(isTrue(overrideThreads)));
	}

	store.subscribe(
		throttle(() => {
			saveState(store.getState());
		}, 1000),
	);
	return store;
}
