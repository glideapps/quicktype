import type { RenderContext } from "../../Renderer.js";
import { BooleanOption, getOptionValues } from "../../RendererOptions/index.js";
import {
    JS_SAFE_INTEGER_RANGE,
    type IntegerRange,
} from "../../support/IntegerRange.js";
import { TargetLanguage } from "../../TargetLanguage.js";
import type { LanguageName, RendererOptions } from "../../types.js";

import { LuaRenderer } from "./LuaRenderer.js";

export const luaOptions = {
    justTypes: new BooleanOption("just-types", "Plain types only", false),
};

export const luaLanguageConfig = {
    displayName: "Lua",
    names: ["lua"],
    extension: "lua",
} as const;

export class LuaTargetLanguage extends TargetLanguage<
    typeof luaLanguageConfig
> {
    // LuaJIT and Lua before 5.3 only have doubles, and so does lua-cjson.
    public getSupportedIntegerRange(): IntegerRange | null {
        return JS_SAFE_INTEGER_RANGE;
    }

    public constructor() {
        super(luaLanguageConfig);
    }

    public getOptions(): typeof luaOptions {
        return luaOptions;
    }

    public get supportsOptionalClassProperties(): boolean {
        return true;
    }

    public get supportsDiscriminatedUnions(): boolean {
        return true;
    }

    protected makeRenderer<Lang extends LanguageName = "lua">(
        renderContext: RenderContext,
        untypedOptionValues: RendererOptions<Lang>,
    ): LuaRenderer {
        return new LuaRenderer(
            this,
            renderContext,
            getOptionValues(luaOptions, untypedOptionValues),
        );
    }
}
