import type { RenderContext } from "../../Renderer.js";
import {
    BooleanOption,
    EnumOption,
    StringOption,
    getOptionValues,
} from "../../RendererOptions/index.js";
import { TargetLanguage } from "../../TargetLanguage.js";
import type { StringTypeMapping } from "../../Type/TypeBuilderUtils.js";
import type { LanguageName, RendererOptions } from "../../types.js";

import { CPlusPlusRenderer } from "./CPlusPlusRenderer.js";

// FIXME: share with CJSON
const namingStyles = {
    "pascal-case": "pascal",
    "original-case": "original",
    "underscore-case": "underscore",
    "camel-case": "camel",
    "upper-underscore-case": "upper-underscore",
    "pascal-case-upper-acronyms": "pascal-upper-acronyms",
    "camel-case-upper-acronyms": "camel-upper-acronyms",
} as const;

export const cPlusPlusOptions = {
    codeFormat: new EnumOption(
        "code-format",
        "Generate classes with getters/setters, instead of structs",
        {
            "with-struct": false,
            "with-getter-setter": true,
        } as const,
        "with-getter-setter",
    ),
    namespace: new StringOption(
        "namespace",
        "Name of the generated namespace(s)",
        "NAME",
        "quicktype",
    ),
    includeLocation: new EnumOption(
        "include-location",
        "Whether json.hpp is to be located globally or locally",
        {
            "local-include": true,
            "global-include": false,
        } as const,
        "local-include",
    ),
    typeNamingStyle: new EnumOption(
        "type-style",
        "Naming style for types",
        namingStyles,
        "pascal-case",
    ),
    memberNamingStyle: new EnumOption(
        "member-style",
        "Naming style for members",
        namingStyles,
        "underscore-case",
    ),
    enumeratorNamingStyle: new EnumOption(
        "enumerator-style",
        "Naming style for enumerators",
        namingStyles,
        "upper-underscore-case",
    ),
    justTypes: new BooleanOption("just-types", "Plain types only", false),
    boost: new BooleanOption(
        "boost",
        "Require a dependency on boost. Without boost, C++17 is required",
        false,
    ),
    hideNullOptional: new BooleanOption(
        "hide-null-optional",
        "Hide null value for optional field",
        false,
    ),
    typeSourceStyle: new EnumOption(
        "source-style",
        "Source code generation type,  whether to generate single or multiple source files",
        {
            "single-source": true,
            "multi-source": false,
        } as const,
        "single-source",
        "secondary",
    ),
    wstring: new EnumOption(
        "wstring",
        "Store strings using Utf-16 std::wstring, rather than Utf-8 std::string",
        {
            "use-string": false,
            "use-wstring": true,
        } as const,
        "use-string",
        "secondary",
    ),
    westConst: new EnumOption(
        "const-style",
        "Put const to the left/west (const T) or right/east (T const)",
        {
            "west-const": true,
            "east-const": false,
        } as const,
        "west-const",
        "secondary",
    ),
    enumType: new StringOption(
        "enum-type",
        "Type of enum class",
        "NAME",
        "int",
        "secondary",
    ),
};

export const cPlusPlusLanguageConfig = {
    displayName: "C++",
    names: ["c++", "cpp", "cplusplus"],
    extension: "cpp",
} as const;

export class CPlusPlusTargetLanguage extends TargetLanguage<
    typeof cPlusPlusLanguageConfig
> {
    public constructor() {
        super(cPlusPlusLanguageConfig);
    }

    public getOptions(): typeof cPlusPlusOptions {
        return cPlusPlusOptions;
    }

    public get supportsUnionsWithBothNumberTypes(): boolean {
        return true;
    }

    public get supportsUnionsWithSeveralStringTypes(): boolean {
        // Both UUIDs and dates are `std::string`.
        return false;
    }

    public get supportsOptionalClassProperties(): boolean {
        return true;
    }

    public get stringTypeMapping(): StringTypeMapping {
        return new Map([
            ["uuid", "uuid"],
            ["date-time", "date-time"],
        ]);
    }

    public get supportsDiscriminatedUnions(): boolean {
        return true;
    }

    protected makeRenderer<Lang extends LanguageName = "c++">(
        renderContext: RenderContext,
        untypedOptionValues: RendererOptions<Lang>,
    ): CPlusPlusRenderer {
        return new CPlusPlusRenderer(
            this,
            renderContext,
            getOptionValues(cPlusPlusOptions, untypedOptionValues),
        );
    }
}
