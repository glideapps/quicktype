import type { RenderContext } from "../../Renderer.js";
import {
    BooleanOption,
    StringOption,
    getOptionValues,
} from "../../RendererOptions/index.js";
import { TargetLanguage } from "../../TargetLanguage.js";
import type { LanguageName, RendererOptions } from "../../types.js";

import { JuliaRenderer } from "./JuliaRenderer.js";

export const juliaOptions = {
    justTypes: new BooleanOption("just-types", "Plain types only", false),
    namespace: new StringOption(
        "namespace",
        "Put the generated code in a module",
        "NAME",
        "",
    ),
};

export const juliaLanguageConfig = {
    displayName: "Julia",
    names: ["julia"],
    extension: "jl",
} as const;

export class JuliaTargetLanguage extends TargetLanguage<
    typeof juliaLanguageConfig
> {
    public constructor() {
        super(juliaLanguageConfig);
    }

    public getOptions(): typeof juliaOptions {
        return juliaOptions;
    }

    // Times and date-times stay strings, because Julia's `Time` and
    // `DateTime` have no UTC offset.
    public get stringTypeMapping() {
        return new Map([["date", "date"] as const, ["uuid", "uuid"] as const]);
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

    protected makeRenderer<Lang extends LanguageName = "julia">(
        renderContext: RenderContext,
        untypedOptionValues: RendererOptions<Lang>,
    ): JuliaRenderer {
        return new JuliaRenderer(
            this,
            renderContext,
            getOptionValues(juliaOptions, untypedOptionValues),
        );
    }
}
