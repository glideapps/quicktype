import type { RenderContext } from "../../Renderer.js";
import {
    BooleanOption,
    EnumOption,
    getOptionValues,
} from "../../RendererOptions/index.js";
import type { IntegerRange } from "../../support/IntegerRange.js";
import { TargetLanguage } from "../../TargetLanguage.js";
import type { LanguageName, RendererOptions } from "../../types.js";

import { OCamlRenderer } from "./OCamlRenderer.js";

export const ocamlOptions = {
    justTypes: new BooleanOption("just-types", "Plain types only", false),
    useList: new EnumOption(
        "array-type",
        "Use t list or t array",
        {
            array: false,
            list: true,
        } as const,
        "list",
    ),
};

export const ocamlLanguageConfig = {
    displayName: "OCaml",
    names: ["ocaml"],
    extension: "ml",
} as const;

export class OCamlTargetLanguage extends TargetLanguage<
    typeof ocamlLanguageConfig
> {
    public constructor() {
        super(ocamlLanguageConfig);
    }

    public getOptions(): typeof ocamlOptions {
        return ocamlOptions;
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

    public canInlineDiscriminatedUnion(_isRecursive: boolean): boolean {
        return true;
    }

    // OCaml uses one bit of each `int` to tell it apart from a pointer.
    public getSupportedIntegerRange(): IntegerRange | null {
        return { min: "-4611686018427387904", max: "4611686018427387903" };
    }

    protected get defaultIndentation(): string {
        return "  ";
    }

    protected makeRenderer<Lang extends LanguageName = "ocaml">(
        renderContext: RenderContext,
        untypedOptionValues: RendererOptions<Lang>,
    ): OCamlRenderer {
        return new OCamlRenderer(
            this,
            renderContext,
            getOptionValues(ocamlOptions, untypedOptionValues),
        );
    }
}
