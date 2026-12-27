import * as _ from "lodash";
import posthog from "posthog-js";
import {
	languageNamed,
	type LanguageName,
	TargetLanguage,
} from "quicktype-core";

import type { SourceType } from "./quicktype";
import type { LanguageOptions } from "./types";

let posthogEnabled = false;
const HONEYDOG_HOST = "https://ingest.honeydog.app";
const POSTHOG_PROJECT_TOKEN =
	"phc_CvPo3CPYCQLrQvd5rXPzwZD7bpsntKgwFgki4dB2Xc3D";

export function initialize() {
	const apiHost = import.meta.env.VITE_POSTHOG_HOST?.trim() || HONEYDOG_HOST;
	const viaHoneydog = apiHost.replace(/\/$/, "") === HONEYDOG_HOST;
	posthog.init(POSTHOG_PROJECT_TOKEN, {
		api_host: apiHost,
		ui_host: viaHoneydog ? "https://us.posthog.com" : null,
		asset_host: viaHoneydog ? "https://us-assets.i.posthog.com" : null,
		defaults: "2026-05-30",
		autocapture: false,
		disable_external_dependency_loading: true,
		disable_session_recording: true,
		capture_pageview: true,
		capture_pageleave: true,
		person_profiles: "identified_only",
	});
	posthogEnabled = true;
}

export function sendEvent(
	category: string,
	action: string,
	label?: string,
	value?: number,
) {
	gtag("event", `${category}.${action}`, { label, value });
	if (posthogEnabled) {
		posthog.capture(`${category}.${action}`, { label, value });
	}
}

export function sendUserLanguage(language: TargetLanguage | LanguageName) {
	const targetLanguage =
		language instanceof TargetLanguage ? language : languageNamed(language);
	gtag("set", "dimension1", targetLanguage.displayName);
	if (posthogEnabled) {
		const properties = {
			language: targetLanguage.name,
			language_display_name: targetLanguage.displayName,
		};
		posthog.register(properties);
		posthog.capture("language_configured", properties);
	}
}

export function setLoggedIn(loggedIn: boolean) {
	gtag("set", "dimension2", loggedIn.toString());
	if (posthogEnabled) posthog.register({ logged_in: loggedIn });
}

interface OutputCopiedEvent {
	language: string;
	inputMode: SourceType;
	jsonSizeBytes: number;
	generatedCode: string;
	copiedCode: string;
	languageOptions: LanguageOptions;
}

export function sendOutputCopied({
	language,
	inputMode,
	jsonSizeBytes,
	generatedCode,
	copiedCode,
	languageOptions,
}: OutputCopiedEvent) {
	const linesCopied = copiedCode.split("\n").length;
	gtag("event", "copy", {
		lines_copied: linesCopied,
		event_label: language,
	});
	if (posthogEnabled) {
		const { rendererOptions, ...inferenceFlags } = languageOptions;
		const options = { ...inferenceFlags, ...rendererOptions };
		posthog.capture("copy", {
			code_size_bytes: new TextEncoder().encode(copiedCode).byteLength,
			generated_code_size_bytes: new TextEncoder().encode(generatedCode)
				.byteLength,
			json_size_bytes: jsonSizeBytes,
			copied_all: copiedCode === generatedCode,
			lines_copied: linesCopied,
			language,
			input_mode: inputMode,
			language_options: options,
			enabled_language_flags: Object.entries(options)
				.filter(([, value]) => value === true)
				.map(([name]) => name),
		});
	}
}

export const sendEventDebounced = _.debounce(sendEvent, 1000);
