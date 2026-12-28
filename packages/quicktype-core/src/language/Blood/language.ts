import type { RenderContext } from "../../Renderer.js";
import { StringOption, getOptionValues } from "../../RendererOptions/index.js";
import { INT64_RANGE, type IntegerRange } from "../../support/IntegerRange.js";
import { TargetLanguage } from "../../TargetLanguage.js";
import type { LanguageName, RendererOptions } from "../../types.js";

import { BloodRenderer } from "./BloodRenderer.js";

export const bloodOptions = {
    namespace: new StringOption(
        "namespace",
        "Generated namespace",
        "NAME",
        "quicktype",
    ),
};

export const bloodLanguageConfig = {
    displayName: "Blood",
    names: ["blood"],
    extension: "blood",
} as const;

export class BloodTargetLanguage extends TargetLanguage<
    typeof bloodLanguageConfig
> {
    public constructor() {
        super(bloodLanguageConfig);
    }

    public getOptions(): typeof bloodOptions {
        return bloodOptions;
    }

    public getSupportedIntegerRange(): IntegerRange | null {
        return INT64_RANGE;
    }

    public get supportsOptionalClassProperties(): boolean {
        return true;
    }

    public get supportsDiscriminatedUnions(): boolean {
        return true;
    }

    // Deriving `std.Json` with a tag doesn't work for recursive types.
    public canInlineDiscriminatedUnion(isRecursive: boolean): boolean {
        return !isRecursive;
    }

    protected makeRenderer<Lang extends LanguageName = "blood">(
        renderContext: RenderContext,
        untypedOptionValues: RendererOptions<Lang>,
    ): BloodRenderer {
        return new BloodRenderer(
            this,
            renderContext,
            getOptionValues(bloodOptions, untypedOptionValues),
        );
    }
}
