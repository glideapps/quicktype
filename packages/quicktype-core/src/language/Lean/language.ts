import type { RenderContext } from "../../Renderer.js";
import {
    BooleanOption,
    StringOption,
    getOptionValues,
} from "../../RendererOptions/index.js";
import { TargetLanguage } from "../../TargetLanguage.js";
import type { LanguageName, RendererOptions } from "../../types.js";

import { LeanRenderer } from "./LeanRenderer.js";

export const leanOptions = {
    justTypes: new BooleanOption("just-types", "Plain types only", false),
    namespace: new StringOption(
        "namespace",
        "Generated namespace",
        "NAME",
        "QuickType",
    ),
};

export const leanLanguageConfig = {
    displayName: "Lean",
    names: ["lean"],
    extension: "lean",
} as const;

export class LeanTargetLanguage extends TargetLanguage<
    typeof leanLanguageConfig
> {
    public constructor() {
        super(leanLanguageConfig);
    }

    public getOptions(): typeof leanOptions {
        return leanOptions;
    }

    public get supportsOptionalClassProperties(): boolean {
        return true;
    }

    protected get defaultIndentation(): string {
        return "  ";
    }

    protected makeRenderer<Lang extends LanguageName = "lean">(
        renderContext: RenderContext,
        untypedOptionValues: RendererOptions<Lang>,
    ): LeanRenderer {
        return new LeanRenderer(
            this,
            renderContext,
            getOptionValues(leanOptions, untypedOptionValues),
        );
    }
}
