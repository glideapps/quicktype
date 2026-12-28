import type { RenderContext } from "../../Renderer.js";
import { StringOption, getOptionValues } from "../../RendererOptions/index.js";
import { TargetLanguage } from "../../TargetLanguage.js";
import type {
    PrimitiveStringTypeKind,
    TransformedStringTypeKind,
} from "../../Type/index.js";
import type { StringTypeMapping } from "../../Type/TypeBuilderUtils.js";
import type { LanguageName, RendererOptions } from "../../types.js";

import { ProtobufRenderer } from "./ProtobufRenderer.js";

export const protobufOptions = {
    packageName: new StringOption(
        "package",
        "Generated package name",
        "NAME",
        "quicktype",
    ),
};

export const protobufLanguageConfig = {
    displayName: "Protobuf",
    names: ["protobuf", "proto"],
    extension: "proto",
} as const;

export class ProtobufTargetLanguage extends TargetLanguage<
    typeof protobufLanguageConfig
> {
    public constructor() {
        super(protobufLanguageConfig);
    }

    public getOptions(): typeof protobufOptions {
        return protobufOptions;
    }

    // The Protobuf style guide asks for two spaces.
    protected get defaultIndentation(): string {
        return "  ";
    }

    public get stringTypeMapping(): StringTypeMapping {
        const mapping: Map<TransformedStringTypeKind, PrimitiveStringTypeKind> =
            new Map();
        mapping.set("date-time", "date-time");
        return mapping;
    }

    public get supportsOptionalClassProperties(): boolean {
        return true;
    }

    public get supportsDiscriminatedUnions(): boolean {
        return true;
    }

    protected makeRenderer<Lang extends LanguageName = "protobuf">(
        renderContext: RenderContext,
        untypedOptionValues: RendererOptions<Lang>,
    ): ProtobufRenderer {
        return new ProtobufRenderer(
            this,
            renderContext,
            getOptionValues(protobufOptions, untypedOptionValues),
        );
    }
}
