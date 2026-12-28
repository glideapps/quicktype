import type { RenderContext } from "../../Renderer.js";
import { BooleanOption, getOptionValues } from "../../RendererOptions/index.js";
import { AcronymStyleOptions, acronymOption } from "../../support/Acronyms.js";
import { TargetLanguage } from "../../TargetLanguage.js";
import type {
    PrimitiveStringTypeKind,
    TransformedStringTypeKind,
} from "../../Type/index.js";
import type { StringTypeMapping } from "../../Type/TypeBuilderUtils.js";
import type { LanguageName, RendererOptions } from "../../types.js";

import { PhpRenderer } from "./PhpRenderer.js";

export const phpOptions = {
    withGet: new BooleanOption("with-get", "Create Getter", true),
    withSet: new BooleanOption("with-set", "Create Setter", false),
    fastGet: new BooleanOption("fast-get", "getter without validation", false),
    acronymStyle: acronymOption(AcronymStyleOptions.Pascal),
    withClosing: new BooleanOption(
        "with-closing",
        "PHP Closing Tag",
        false,
        "secondary",
    ),
};

export const phpLanguageConfig = {
    displayName: "PHP",
    names: ["php"],
    extension: "php",
} as const;

export class PhpTargetLanguage extends TargetLanguage<
    typeof phpLanguageConfig
> {
    public constructor() {
        super(phpLanguageConfig);
    }

    public getOptions(): typeof phpOptions {
        return phpOptions;
    }

    public get supportsUnionsWithBothNumberTypes(): boolean {
        return true;
    }

    public get supportsUnionsWithSeveralStringTypes(): boolean {
        // UUIDs and dates are both strings in JSON, so `from` can't tell them
        // apart.
        return false;
    }

    public get supportsDiscriminatedUnions(): boolean {
        return true;
    }

    protected makeRenderer<Lang extends LanguageName = "php">(
        renderContext: RenderContext,
        untypedOptionValues: RendererOptions<Lang>,
    ): PhpRenderer {
        const options = getOptionValues(phpOptions, untypedOptionValues);
        return new PhpRenderer(this, renderContext, options);
    }

    public get stringTypeMapping(): StringTypeMapping {
        const mapping: Map<TransformedStringTypeKind, PrimitiveStringTypeKind> =
            new Map();
        // "date" and "time" are not implemented in the renderer (it throws
        // on them), so let them fall back to plain strings.
        mapping.set("uuid", "uuid");
        mapping.set("date-time", "date-time");
        return mapping;
    }
}
