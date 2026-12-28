import type { InferenceFlagName, OptionDefinition } from "quicktype-core";

/// How the options panel presents an option. Text in `backticks` is shown as
/// code.
export interface OptionText {
	label: string;
	/// One plain sentence under the label, for options whose label isn't enough.
	help?: string;
	/// Labels for an enum option's values, by value.
	values?: Record<string, string>;
}

// quicktype-core's option descriptions are written for the CLI's help, where
// each one has a line to itself. The panel is narrow, so options with a long or
// cryptic description get a short label and an explanation here. Options that
// aren't listed use quicktype-core's description as their label.
//
// Keys are option names. "language:option" applies to one language and wins
// over the plain option name.
export const optionText: Record<string, Partial<OptionText>> = {
	// Shared
	"just-types": { help: "Leave out the code that reads and writes JSON." },
	"just-schema": { help: "Leave out the inferred TypeScript types." },
	"acronym-style": {
		label: "Acronyms in names",
		values: {
			original: "As written",
			pascal: "Uppercase (URL)",
			camel: "Capitalized (Url)",
			lowerCase: "Lowercase (url)",
		},
	},

	// TypeScript, Flow, JavaScript
	"runtime-typecheck": {
		label: "Verify JSON at runtime",
		help: "Throw an error if parsed JSON doesn't match the types.",
	},
	"runtime-typecheck-ignore-unknown-properties": {
		label: "Allow unknown properties",
		help: "Don't check properties that aren't in the types.",
	},
	converters: {
		label: "Generate converters for",
		values: {
			"top-level": "Top-level types",
			"all-objects": "All object types",
		},
	},
	"raw-type": {
		label: "Converters accept",
		values: { json: "JSON strings", any: "Parsed values" },
	},
	"nice-property-names": {
		label: "JavaScript-style property names",
		help: "For example, `first_name` becomes `firstName`.",
	},
	"explicit-unions": {
		label: "Name union types",
		help: "Declare each union as its own type instead of inline.",
	},
	"prefer-unions": {
		label: "Unions instead of enums",
		help: 'For example, `"red" | "blue"`.',
	},
	"prefer-types": {
		label: "Types instead of interfaces",
		help: "Declare objects with `type` instead of `interface`.",
	},
	"prefer-const-values": {
		label: "Inline single-value enums",
		help: "Use the string itself when an enum has only one value.",
	},
	readonly: { label: "Read-only properties" },
	"prefer-unknown": { label: "`unknown` instead of `any`" },
	"flow:prefer-unknown": { label: "`mixed` instead of `any`" },
	"module-system": {
		label: "Module system",
		values: { "common-js": "CommonJS", es6: "ES6" },
	},

	// Python
	"python:nice-property-names": {
		label: "Pythonic property names",
		help: "For example, `firstName` becomes `first_name`.",
	},
	"pydantic-base-model": { label: "Use Pydantic `BaseModel`" },

	// Swift
	initializers: { label: "Initializers and mutators" },
	"coding-keys": {
		label: "Explicit coding keys",
		help: "Write out every `CodingKey` value in `Codable` types.",
	},
	"coding-keys-protocol": { label: "Protocols for `CodingKeys`" },
	"struct-or-class": { label: "Structs or classes" },
	"final-classes": { label: "Final classes" },
	"mutable-properties": {
		label: "Mutable properties",
		help: "Declare properties with `var` instead of `let`.",
	},
	"objective-c-support": {
		label: "Objective-C support",
		help: "Classes inherit from `NSObject` and use `@objcMembers`.",
	},
	"optional-enums": {
		label: "Tolerate unknown enum values",
		help: "Use `nil` when a value matches no case. Requires the OptionallyDecodable package.",
	},
	sendable: { label: "`Sendable` types" },
	"multi-file-output": {
		label: "Split into files",
		help: "Put each type in its own file.",
	},
	"support-linux": { label: "Linux support" },
	protocol: {
		label: "Conform to",
		values: { none: "None", equatable: "Equatable", hashable: "Hashable" },
	},

	// Dart
	"coders-in-class": {
		label: "Encoder and decoder in class",
		help: "Put them in each class instead of top-level functions.",
	},
	"from-map": {
		label: "`fromMap()` and `toMap()`",
		help: "Use these method names instead of `fromJson()` and `toJson()`.",
	},
	"required-props": { label: "Make all properties required" },
	"final-props": { label: "Make all properties final" },
	"copy-with": { label: "Generate `copyWith()`" },
	"use-freezed": { label: "Freezed classes" },
	"use-hive": { label: "Hive type adapters" },
	"use-json-annotation": { label: "`json_serializable` annotations" },
	"part-name": { label: "Name in `part` directive" },

	// Elm, Haskell
	"array-type": { label: "Array type" },
	module: { label: "Module name" },

	// C#
	"cs:array-type": {
		label: "Array type",
		values: { array: "T[]", list: "List<T>" },
	},
	"java:array-type": {
		label: "Array type",
		values: { array: "T[]", list: "List<T>" },
	},
	"cs:framework": {
		label: "Serialization framework",
		values: {
			NewtonSoft: "Newtonsoft.Json",
			SystemTextJson: "System.Text.Json",
		},
	},
	virtual: { label: "Virtual properties" },
	"use-records": {
		label: "Records instead of classes",
		help: "Requires C# 9 or later.",
	},
	"any-type": {
		label: "Type for any value",
		values: { object: "object", dynamic: "dynamic" },
	},
	"number-type": {
		label: "Type for numbers",
		values: { double: "double", decimal: "decimal" },
	},
	"check-required": {
		label: "Check required properties",
		help: "Fail if a required property is missing.",
	},
	"keep-property-name": {
		label: "Keep original property names",
		help: "Use the names from the JSON as they are.",
	},
	"dateonly-timeonly-converters": {
		label: "`DateOnly` and `TimeOnly` converters",
		help: "Requires .NET 6 or later.",
	},

	// C++ and C
	"source-style": {
		label: "Source files",
		values: { "single-source": "One file", "multi-source": "Multiple files" },
	},
	"include-location": {
		label: "Include `json.hpp` as",
		values: {
			"local-include": '"json.hpp"',
			"global-include": "<nlohmann/json.hpp>",
		},
	},
	"code-format": {
		label: "Objects",
		values: {
			"with-struct": "Structs",
			"with-getter-setter": "Classes with getters and setters",
		},
	},
	wstring: {
		label: "Strings",
		values: {
			"use-string": "std::string (UTF-8)",
			"use-wstring": "std::wstring (UTF-16)",
		},
	},
	"const-style": {
		label: "Position of `const`",
		values: { "west-const": "const T", "east-const": "T const" },
	},
	"enum-type": { label: "Underlying type of enums" },
	"type-style": { label: "Type names" },
	"member-style": { label: "Member names" },
	"enumerator-style": { label: "Enumerator names" },
	boost: {
		label: "Use Boost",
		help: "Without Boost, the code requires C++17.",
	},
	"hide-null-optional": {
		label: "Omit empty optional fields",
		help: "Leave them out of the JSON instead of writing `null`.",
	},
	"integer-size": {
		label: "Integer type",
		values: {
			int8_t: "int8_t",
			int16_t: "int16_t",
			int32_t: "int32_t",
			int64_t: "int64_t",
		},
	},
	"hashtable-size": {
		label: "Hashtable size",
		help: "Used when creating maps.",
	},
	"typedef-alias": {
		label: "Typedef aliases",
		help: "For unions, structs, and enums.",
		values: { "no-typedef": "No", "add-typedef": "Yes" },
	},
	"print-style": {
		label: "Printed JSON",
		values: {
			"print-formatted": "Formatted",
			"print-unformatted": "Unformatted",
		},
	},
	"header-only": { label: "Header only" },

	// Go
	"just-types-and-package": {
		label: "Plain types with package",
		help: "Like plain types only, but keep the `package` line.",
	},
	package: { label: "Package" },
	"field-tags": {
		label: "Field tags",
		help: "Separate tags with commas, such as `json,yaml`.",
	},
	"omit-empty": { label: "`omitempty` on optional fields" },
	"enum-type-name-suffix": {
		label: "Type name in enum constants",
		help: "Add the enum's type name to the end of each constant.",
	},

	// Java
	"datetime-provider": {
		label: "Date and time types",
		values: { java8: "Java 8", legacy: "Legacy" },
	},
	lombok: { label: "Use Lombok" },
	"lombok-copy-annotations": { label: "Copy accessor annotations" },

	// Rust
	"derive-debug": { label: "Derive `Debug`" },
	"derive-clone": { label: "Derive `Clone`" },
	"derive-partial-eq": { label: "Derive `PartialEq`" },
	"skip-serializing-none": {
		label: "Omit empty `Option` fields",
		help: "Leave them out of the JSON instead of writing `null`.",
	},
	"leading-comments": {
		label: "Usage comments",
		help: "Start the file with an example of how to use it.",
	},
	"integer-type": {
		label: "Integer type",
		values: {
			conservative: "Choose automatically",
			"force-i32": "Always i32",
			"force-i64": "Always i64",
		},
	},

	// PHP
	"with-get": { label: "Getters" },
	"fast-get": { label: "Skip validation in getters" },
	"with-set": { label: "Setters" },
	"with-closing": { label: "Closing `?>` tag" },

	// Objective-C
	features: { label: "Output" },
	"extra-comments": { label: "Explanatory comments" },

	// OpenAPI
	"openapi-version": { help: "Some tools don't support 3.1 yet." },
	"openapi:format": { label: "Format", values: { yaml: "YAML", json: "JSON" } },

	// Several languages
	namespace: { label: "Namespace" },
	"elixir:namespace": { label: "Module namespace" },
};

export const inferenceText: Record<InferenceFlagName, OptionText> = {
	inferMaps: {
		label: "Detect maps",
		help: "Use a map when an object's keys look like data, not property names.",
	},
	inferEnums: {
		label: "Detect enums",
		help: "Use an enum when a string has only a few distinct values.",
	},
	inferUuids: { label: "Detect UUIDs" },
	inferDateTimes: { label: "Detect dates and times" },
	inferIntegerStrings: {
		label: "Detect integers in strings",
		help: 'For example, `"1"` becomes `1`.',
	},
	inferBooleanStrings: {
		label: "Detect booleans in strings",
		help: 'For example, `"true"` becomes `true`.',
	},
	combineClasses: {
		label: "Merge similar classes",
		help: "Combine classes that share most of their properties.",
	},
	ignoreJsonRefs: {
		label: "Ignore `$ref`",
		help: "Treat `$ref` as an ordinary property, not a link to another part of the JSON.",
	},
};

export function textForOption(
	languageName: string,
	def: Pick<OptionDefinition, "name" | "description">,
): OptionText {
	return {
		label: def.description,
		...optionText[def.name],
		...optionText[`${languageName}:${def.name}`],
	};
}

/// The text without the backticks that mark code.
export function plainText(text: string): string {
	return text.replaceAll("`", "");
}
