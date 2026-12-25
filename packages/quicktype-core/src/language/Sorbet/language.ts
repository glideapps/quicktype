import type { RenderContext } from "../../Renderer.js";
import {
    BooleanOption,
    StringOption,
    getOptionValues,
} from "../../RendererOptions/index.js";
import type { IntegerRange } from "../../support/IntegerRange.js";
import { TargetLanguage } from "../../TargetLanguage.js";
import type { LanguageName, RendererOptions } from "../../types.js";

import { SorbetRenderer } from "./SorbetRenderer.js";

export const sorbetOptions = {
    justTypes: new BooleanOption("just-types", "Plain types only", false),
    namespace: new StringOption(
        "namespace",
        "Specify a wrapping Namespace",
        "NAME",
        "",
        "secondary",
    ),
};

export const sorbetLanguageConfig = {
    displayName: "Sorbet",
    names: ["sorbet"],
    extension: "rb",
} as const;

export class SorbetTargetLanguage extends TargetLanguage<
    typeof sorbetLanguageConfig
> {
    // Ruby's integers are arbitrary-precision.
    public getSupportedIntegerRange(): IntegerRange | null {
        return null;
    }

    public constructor() {
        super(sorbetLanguageConfig);
    }

    public getOptions(): typeof sorbetOptions {
        return sorbetOptions;
    }

    public get stringTypeMapping() {
        return new Map([
            ["date", "date"] as const,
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

    protected makeRenderer<Lang extends LanguageName = "sorbet">(
        renderContext: RenderContext,
        untypedOptionValues: RendererOptions<Lang>,
    ): SorbetRenderer {
        return new SorbetRenderer(
            this,
            renderContext,
            getOptionValues(sorbetOptions, untypedOptionValues),
        );
    }
}
