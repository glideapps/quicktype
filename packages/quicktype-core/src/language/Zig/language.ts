import type { RenderContext } from "../../Renderer.js";
import { BooleanOption, getOptionValues } from "../../RendererOptions/index.js";
import { INT64_RANGE, type IntegerRange } from "../../support/IntegerRange.js";
import { TargetLanguage } from "../../TargetLanguage.js";
import type { LanguageName, RendererOptions } from "../../types.js";

import { ZigRenderer } from "./ZigRenderer.js";

export const zigOptions = {
    justTypes: new BooleanOption("just-types", "Plain types only", false),
};

export const zigLanguageConfig = {
    displayName: "Zig",
    names: ["zig"],
    extension: "zig",
} as const;

export class ZigTargetLanguage extends TargetLanguage<
    typeof zigLanguageConfig
> {
    public constructor() {
        super(zigLanguageConfig);
    }

    public getOptions(): typeof zigOptions {
        return zigOptions;
    }

    public getSupportedIntegerRange(): IntegerRange | null {
        return INT64_RANGE;
    }

    public get supportsOptionalClassProperties(): boolean {
        return true;
    }

    public get supportsUnionsWithBothNumberTypes(): boolean {
        return true;
    }

    public get supportsDiscriminatedUnions(): boolean {
        return true;
    }

    protected makeRenderer<Lang extends LanguageName = "zig">(
        renderContext: RenderContext,
        untypedOptionValues: RendererOptions<Lang>,
    ): ZigRenderer {
        return new ZigRenderer(
            this,
            renderContext,
            getOptionValues(zigOptions, untypedOptionValues),
        );
    }
}
