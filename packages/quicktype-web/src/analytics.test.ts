import { beforeEach, describe, expect, it, vi } from "vitest";
import posthog from "posthog-js";

import * as analytics from "./analytics";
import { SourceType } from "./quicktype";
import type { LanguageOptions } from "./types";

vi.mock("posthog-js", () => ({
	default: {
		capture: vi.fn(),
		init: vi.fn(),
		register: vi.fn(),
	},
}));

describe("PostHog analytics", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.stubGlobal("gtag", vi.fn());
		analytics.initialize();
	});

	it("captures the configured language", () => {
		analytics.sendUserLanguage("typescript");

		expect(posthog.capture).toHaveBeenCalledWith("language_configured", {
			language: "typescript",
			language_display_name: "TypeScript",
		});
	});

	it("captures copy sizes and language options", () => {
		analytics.sendOutputCopied({
			language: "typescript",
			inputMode: SourceType.Schema,
			jsonSizeBytes: 42,
			generatedCode: "é\nx",
			copiedCode: "é",
			languageOptions: {
				allPropertiesOptional: false,
				inferMaps: true,
				rendererOptions: {
					"just-types": true,
					"runtime-typecheck": false,
				},
			} as unknown as LanguageOptions,
		});

		expect(posthog.capture).toHaveBeenCalledWith("copy", {
			code_size_bytes: 2,
			generated_code_size_bytes: 4,
			json_size_bytes: 42,
			copied_all: false,
			lines_copied: 1,
			language: "typescript",
			input_mode: "JSON Schema",
			language_options: {
				allPropertiesOptional: false,
				inferMaps: true,
				"just-types": true,
				"runtime-typecheck": false,
			},
			enabled_language_flags: ["inferMaps", "just-types"],
		});
	});
});
