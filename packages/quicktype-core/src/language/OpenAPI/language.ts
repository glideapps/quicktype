import type { RenderContext } from "../../Renderer.js";
import { EnumOption, getOptionValues } from "../../RendererOptions/index.js";
import type { IntegerRange } from "../../support/IntegerRange.js";
import { TargetLanguage } from "../../TargetLanguage.js";
import {
    type StringTypeMapping,
    getNoStringTypeMapping,
} from "../../Type/TypeBuilderUtils.js";
import type { LanguageName, RendererOptions } from "../../types.js";

import { OpenAPIRenderer } from "./OpenAPIRenderer.js";

export const openAPIOptions = {
    version: new EnumOption(
        "openapi-version",
        "OpenAPI version",
        {
            "3.1": "3.1.0",
            "3.0": "3.0.3",
        } as const,
        "3.1",
    ),
    format: new EnumOption(
        "format",
        "Document format",
        {
            yaml: "yaml",
            json: "json",
        } as const,
        "yaml",
    ),
};

export const openAPILanguageConfig = {
    displayName: "OpenAPI",
    names: ["openapi"],
    extension: "yaml",
} as const;

export class OpenAPITargetLanguage extends TargetLanguage<
    typeof openAPILanguageConfig
> {
    public constructor() {
        super(openAPILanguageConfig);
    }

    // The `integer` type is unbounded, like in JSON Schema.
    public getSupportedIntegerRange(): IntegerRange | null {
        return null;
    }

    public getOptions(): typeof openAPIOptions {
        return openAPIOptions;
    }

    public get stringTypeMapping(): StringTypeMapping {
        return getNoStringTypeMapping();
    }

    public get supportsOptionalClassProperties(): boolean {
        return true;
    }

    public get supportsFullObjectType(): boolean {
        return true;
    }

    public get supportsDiscriminatedUnions(): boolean {
        return true;
    }

    public get supportsUntaggedUnions(): boolean {
        return true;
    }

    public get rejectsUnknownProperties(): boolean {
        return true;
    }

    protected makeRenderer<Lang extends LanguageName = "openapi">(
        renderContext: RenderContext,
        untypedOptionValues: RendererOptions<Lang>,
    ): OpenAPIRenderer {
        return new OpenAPIRenderer(
            this,
            renderContext,
            getOptionValues(openAPIOptions, untypedOptionValues),
        );
    }
}
