import type { RenderContext } from "../../Renderer.js";
import {
    BooleanOption,
    EnumOption,
    StringOption,
    getOptionValues,
} from "../../RendererOptions/index.js";
import { TargetLanguage } from "../../TargetLanguage.js";
import type {
    PrimitiveStringTypeKind,
    TransformedStringTypeKind,
} from "../../Type/index.js";
import type { StringTypeMapping } from "../../Type/TypeBuilderUtils.js";
import type { LanguageName, RendererOptions } from "../../types.js";

import { FSharpRenderer } from "./FSharpRenderer.js";

export const fSharpOptions = {
    namespace: new StringOption(
        "namespace",
        "Generated namespace",
        "NAME",
        "QuickType",
    ),
    useList: new EnumOption(
        "array-type",
        "Use T list or T array",
        {
            array: false,
            list: true,
        } as const,
        "list",
    ),
    justTypes: new BooleanOption("just-types", "Plain types only", false),
};

export const fSharpLanguageConfig = {
    displayName: "F#",
    names: ["fs", "fsharp"],
    extension: "fs",
} as const;

export class FSharpTargetLanguage extends TargetLanguage<
    typeof fSharpLanguageConfig
> {
    public constructor() {
        super(fSharpLanguageConfig);
    }

    public getOptions(): typeof fSharpOptions {
        return fSharpOptions;
    }

    // Times stay strings, because `TimeOnly` would lose their UTC offset.
    public get stringTypeMapping(): StringTypeMapping {
        const mapping: Map<TransformedStringTypeKind, PrimitiveStringTypeKind> =
            new Map();
        mapping.set("date", "date");
        mapping.set("date-time", "date-time");
        mapping.set("uuid", "uuid");
        return mapping;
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

    protected makeRenderer<Lang extends LanguageName = "fs">(
        renderContext: RenderContext,
        untypedOptionValues: RendererOptions<Lang>,
    ): FSharpRenderer {
        return new FSharpRenderer(
            this,
            renderContext,
            getOptionValues(fSharpOptions, untypedOptionValues),
        );
    }
}
