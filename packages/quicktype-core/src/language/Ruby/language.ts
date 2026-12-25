import type { RenderContext } from "../../Renderer.js";
import {
    BooleanOption,
    EnumOption,
    StringOption,
    getOptionValues,
} from "../../RendererOptions/index.js";
import type { IntegerRange } from "../../support/IntegerRange.js";
import { TargetLanguage } from "../../TargetLanguage.js";
import type { LanguageName, RendererOptions } from "../../types.js";

import { RubyRenderer } from "./RubyRenderer.js";
import { Strictness } from "./utils.js";

export const rubyOptions = {
    justTypes: new BooleanOption("just-types", "Plain types only", false),
    strictness: new EnumOption(
        "strictness",
        "Type strictness",
        {
            strict: Strictness.Strict,
            coercible: Strictness.Coercible,
            none: Strictness.None,
        } as const,
        "strict",
    ),
    namespace: new StringOption(
        "namespace",
        "Specify a wrapping Namespace",
        "NAME",
        "",
        "secondary",
    ),
};

export const rubyLanguageConfig = {
    displayName: "Ruby",
    names: ["ruby"],
    extension: "rb",
} as const;

export class RubyTargetLanguage extends TargetLanguage<
    typeof rubyLanguageConfig
> {
    // Ruby's integers are arbitrary-precision.
    public getSupportedIntegerRange(): IntegerRange | null {
        return null;
    }

    public constructor() {
        super(rubyLanguageConfig);
    }

    public getOptions(): typeof rubyOptions {
        return rubyOptions;
    }

    public get stringTypeMapping() {
        return new Map([
            ["uuid", "uuid"] as const,
            ["date-time", "date-time"] as const,
        ]);
    }

    public get supportsOptionalClassProperties(): boolean {
        return true;
    }

    protected get defaultIndentation(): string {
        return "  ";
    }

    public get supportsDiscriminatedUnions(): boolean {
        return true;
    }

    protected makeRenderer<Lang extends LanguageName = "ruby">(
        renderContext: RenderContext,
        untypedOptionValues: RendererOptions<Lang>,
    ): RubyRenderer {
        return new RubyRenderer(
            this,
            renderContext,
            getOptionValues(rubyOptions, untypedOptionValues),
        );
    }
}
