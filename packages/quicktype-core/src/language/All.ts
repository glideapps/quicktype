import type { TargetLanguage } from "../TargetLanguage.js";

import { BloodTargetLanguage } from "./Blood/index.js";
import { CJSONTargetLanguage } from "./CJSON/index.js";
import { CPlusPlusTargetLanguage } from "./CPlusPlus/index.js";
import { CSharpTargetLanguage } from "./CSharp/index.js";
import { CrystalTargetLanguage } from "./Crystal/index.js";
import { DartTargetLanguage } from "./Dart/index.js";
import { ElixirTargetLanguage } from "./Elixir/index.js";
import { ElmTargetLanguage } from "./Elm/index.js";
import { FSharpTargetLanguage } from "./FSharp/index.js";
import { GleamTargetLanguage } from "./Gleam/index.js";
import { GoTargetLanguage } from "./Golang/index.js";
import { HaskellTargetLanguage } from "./Haskell/index.js";
import { JSONSchemaTargetLanguage } from "./JSONSchema/index.js";
import { JavaTargetLanguage } from "./Java/index.js";
import { JavaScriptTargetLanguage } from "./JavaScript/index.js";
import { JavaScriptPropTypesTargetLanguage } from "./JavaScriptPropTypes/index.js";
import { JuliaTargetLanguage } from "./Julia/index.js";
import { KotlinTargetLanguage } from "./Kotlin/index.js";
import { LeanTargetLanguage } from "./Lean/index.js";
import { LuaTargetLanguage } from "./Lua/index.js";
import { ObjectiveCTargetLanguage } from "./Objective-C/index.js";
import { OpenAPITargetLanguage } from "./OpenAPI/index.js";
import { OCamlTargetLanguage } from "./OCaml/index.js";
import { PhpTargetLanguage } from "./Php/index.js";
import { PikeTargetLanguage } from "./Pike/index.js";
import { ProtobufTargetLanguage } from "./Protobuf/index.js";
import { PythonTargetLanguage } from "./Python/index.js";
import { RubyTargetLanguage } from "./Ruby/index.js";
import { RustTargetLanguage } from "./Rust/index.js";
import { Scala3TargetLanguage } from "./Scala3/index.js";
import { SmithyTargetLanguage } from "./Smithy4s/index.js";
import { SorbetTargetLanguage } from "./Sorbet/index.js";
import { SwiftTargetLanguage } from "./Swift/index.js";
import { TypeScriptEffectSchemaTargetLanguage } from "./TypeScriptEffectSchema/index.js";
import {
    FlowTargetLanguage,
    TypeScriptTargetLanguage,
} from "./TypeScriptFlow/index.js";
import { TypeScriptZodTargetLanguage } from "./TypeScriptZod/index.js";
import { ZigTargetLanguage } from "./Zig/index.js";
import type {
    LanguageDisplayName,
    LanguageName,
    LanguageNameMap,
} from "./types.js";

export const all = [
    new BloodTargetLanguage(),
    new CJSONTargetLanguage(),
    new CPlusPlusTargetLanguage(),
    new CrystalTargetLanguage(),
    new CSharpTargetLanguage(),
    new DartTargetLanguage(),
    new ElixirTargetLanguage(),
    new ElmTargetLanguage(),
    new FlowTargetLanguage(),
    new FSharpTargetLanguage(),
    new GleamTargetLanguage(),
    new GoTargetLanguage(),
    new HaskellTargetLanguage(),
    new JavaTargetLanguage(),
    new JavaScriptTargetLanguage(),
    new JavaScriptPropTypesTargetLanguage(),
    new JSONSchemaTargetLanguage(),
    new JuliaTargetLanguage(),
    new KotlinTargetLanguage(),
    new LeanTargetLanguage(),
    new LuaTargetLanguage(),
    new ObjectiveCTargetLanguage(),
    new OpenAPITargetLanguage(),
    new OCamlTargetLanguage(),
    new PhpTargetLanguage(),
    new PikeTargetLanguage(),
    new ProtobufTargetLanguage(),
    new PythonTargetLanguage(),
    new RubyTargetLanguage(),
    new RustTargetLanguage(),
    new Scala3TargetLanguage(),
    new SmithyTargetLanguage(),
    new SorbetTargetLanguage(),
    new SwiftTargetLanguage(),
    new TypeScriptTargetLanguage(),
    new TypeScriptEffectSchemaTargetLanguage(),
    new TypeScriptZodTargetLanguage(),
    new ZigTargetLanguage(),
] as const;

// biome-ignore lint/suspicious/noUnusedExpressions: compile-time type check via satisfies
all satisfies readonly TargetLanguage[];

/**
 * Returns the `TargetLanguage` registered under `name`.
 *
 * `name` must be one of the `LanguageName` literals, so plain strings from
 * CLI arguments or configuration must first be narrowed with
 * {@link isLanguageName}.  Throws if no language in `targetLanguages` is
 * named `name`, which can only happen when passing a custom language list.
 */
export function languageNamed<Name extends LanguageName>(
    name: Name,
    targetLanguages: readonly TargetLanguage[] = all,
): LanguageNameMap[Name] {
    const foundLanguage = targetLanguages.find((language) =>
        language.names.includes(name),
    );
    if (!foundLanguage) {
        throw new Error(`Unknown language name: ${name}`);
    }

    return foundLanguage as LanguageNameMap[Name];
}

/**
 * Type guard that narrows a runtime `string` to `LanguageName`.
 *
 * Use this to validate untrusted input — CLI arguments, configuration
 * files, HTTP parameters — before passing it to `quicktype` or
 * `jsonInputForTargetLanguage`, instead of casting with `as LanguageName`.
 *
 * @example
 * const lang = process.argv[2];
 * if (!isLanguageName(lang)) {
 *     throw new Error(`Unknown language: ${lang}`);
 * }
 * // lang now has type LanguageName
 * await quicktype({ inputData, lang });
 */
export function isLanguageName(maybeName: string): maybeName is LanguageName {
    if (
        all.some((lang) =>
            (lang.names as readonly string[]).includes(maybeName),
        )
    ) {
        return true;
    }

    return false;
}

export function isLanguageDisplayName(
    maybeName: string,
): maybeName is LanguageDisplayName {
    if (all.some((lang) => lang.displayName === maybeName)) {
        return true;
    }

    return false;
}
