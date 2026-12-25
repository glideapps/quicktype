import type { RenderContext } from "../../Renderer.js";
import { BooleanOption, getOptionValues } from "../../RendererOptions/index.js";
import type { IntegerRange } from "../../support/IntegerRange.js";
import { TargetLanguage } from "../../TargetLanguage.js";
import type { LanguageName, RendererOptions } from "../../types.js";

import { GleamRenderer } from "./GleamRenderer.js";

export const gleamOptions = {
    justTypes: new BooleanOption("just-types", "Plain types only", false),
};

export const gleamLanguageConfig = {
    displayName: "Gleam",
    names: ["gleam"],
    extension: "gleam",
} as const;

export class GleamTargetLanguage extends TargetLanguage<
    typeof gleamLanguageConfig
> {
    public constructor() {
        super(gleamLanguageConfig);
    }

    // Gleam's Int is an Erlang arbitrary-precision integer.
    public getSupportedIntegerRange(): IntegerRange | null {
        return null;
    }

    public get supportsOptionalClassProperties(): boolean {
        return true;
    }

    // On Erlang, `decode.int` and `decode.float` are disjoint, and the
    // union decoder keeps its double variant strict — no `int.to_float`
    // widening — when an integer variant is present, so neither numeric
    // variant can swallow the other's values.
    public get supportsUnionsWithBothNumberTypes(): boolean {
        return true;
    }

    public get supportsDiscriminatedUnions(): boolean {
        return true;
    }

    public canInlineDiscriminatedUnion(_isRecursive: boolean): boolean {
        return true;
    }

    protected makeRenderer<Lang extends LanguageName = "gleam">(
        renderContext: RenderContext,
        untypedOptionValues: RendererOptions<Lang>,
    ): GleamRenderer {
        return new GleamRenderer(
            this,
            renderContext,
            getOptionValues(gleamOptions, untypedOptionValues),
        );
    }

    protected get defaultIndentation(): string {
        return "  ";
    }

    public getOptions(): typeof gleamOptions {
        return gleamOptions;
    }
}
