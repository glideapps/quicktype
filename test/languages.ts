import type { LanguageName } from "quicktype-core";

// @ts-expect-error: ../dist only exists after the root package is built
import type { RendererOptions } from "../dist/quicktype-core/Run";

// Shared `skipSchema` lists for failure modes that many languages have in
// common.  Spread these into a language's `skipSchema` instead of repeating
// the individual entries.  When a new test schema hits one of these failure
// modes, add it to the shared list so every affected language skips it at
// once.

// The language makes no int/double distinction in unions (e.g. an integer is
// implicitly accepted where a float union member is expected), so fail
// samples that rely on rejecting an int where a double is expected (or vice
// versa) do not fail.  Add any new schema whose fail sample relies on the
// int/float distinction.
const skipsIntFloatUnions = [
    "integer-float-union.schema",
    "minmax.schema",
    "union-int-double.schema",
];

// Untyped unions are unsupported: class|map unions and implicit class|array
// unions either don't compile or don't fail on the expected-failure samples.
// Add any new schema that relies on such unions.
const skipsUntypedUnions = [
    "class-map-union.schema",
    "implicit-class-array-union.schema",
];

// The generated code does not reject wrong-typed values in typed maps (a
// map<string, T> accepts values that are not T), so the bare `.fail.json`
// samples for these map-valued schemas do not fail as expected.  Add any new
// schema whose fail sample relies on rejecting a mistyped map value.
const skipsMapValueValidation = [
    "go-schema-pattern-properties.schema",
    "unevaluated-properties.schema",
];

export type LanguageFeature =
    | "enum"
    | "union"
    | "discriminated-union"
    | "untagged-union"
    | "no-defaults"
    | "strict-optional"
    | "date-time"
    | "date"
    | "time"
    | "integer"
    | "integer-string"
    | "bool-string"
    | "uuid"
    | "minmax"
    | "minmaxInteger"
    | "minmaxlength"
    | "minmaxitems"
    | "pattern";

export interface Language {
    name: LanguageName;
    base: string;
    setupCommand?: string;
    compileCommand?: string;
    compileCommandForOptions?: (options: RendererOptions) => string | undefined;
    runCommand?: (sample: string) => string;
    copyInput?: boolean;
    diffViaSchema: boolean;
    roundtripViaSchema?: boolean;
    skipDiffViaSchema: string[];
    allowMissingNull: boolean;
    features: LanguageFeature[];
    output: string;
    topLevel: string;
    skipJSON?: string[];
    includeJSON?: string[];
    skipSchema: string[];
    rendererOptions: RendererOptions;
    quickTestRendererOptions: (RendererOptions | [string, RendererOptions])[];
    sourceFiles?: string[];
}

export const JSONSchemaLanguage: Language = {
    name: "schema",
    base: "test/fixtures/schema",
    runCommand(sample: string) {
        return `node main.js "${sample}"`;
    },
    diffViaSchema: false,
    skipDiffViaSchema: [],
    allowMissingNull: false,
    features: [
        "enum",
        "union",
        "untagged-union",
        "no-defaults",
        "strict-optional",
        "date-time",
        "uuid",
        "integer",
        "minmax",
        "minmaxInteger",
        "minmaxitems",
        "minmaxlength",
        "minmaxitems",
        "pattern",
    ],
    output: "TopLevel.schema",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [],
    rendererOptions: {},
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/JSONSchema/JSONSchemaRenderer.ts"],
};

// Bundling once and running the result with plain Node is much faster than
// starting tsx (or npm, which then starts tsx) for every sample.
const bundleTypeScript =
    "esbuild main.ts --bundle --platform=node --outfile=main.cjs --log-level=error";

export const CSharpLanguage: Language = {
    name: "csharp",
    base: "test/fixtures/csharp",
    // https://github.com/dotnet/cli/issues/1582
    setupCommand: "dotnet restore -p:CheckEolTargetFramework=false --no-cache",
    // Build once per generated program instead of letting "dotnet run"
    // re-evaluate the build for every sample.  Warnings are errors because
    // generated code must compile without them.
    compileCommand:
        "dotnet build --no-restore -warnaserror -p:CheckEolTargetFramework=false",
    runCommand(sample: string) {
        return `dotnet bin/Debug/net8.0/test.dll "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: [],
    allowMissingNull: false,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "strict-optional",
        "date-time",
        "integer-string",
        "bool-string",
        "uuid",
        "minmax",
        "minmaxInteger",
        "minmaxlength",
    ],
    output: "QuickType.cs",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [],
    // The default framework is SystemTextJson; this fixture deliberately
    // pins NewtonSoft so the Newtonsoft renderer keeps end-to-end coverage.
    // .NET 8 can't compile the default version, which `CSharp15Language` covers.
    rendererOptions: {
        "check-required": "true",
        framework: "NewtonSoft",
        "csharp-version": "8",
    },
    quickTestRendererOptions: [
        { "array-type": "list" },
        // These keep the code paths of the older language versions covered.
        { "csharp-version": "5" },
        { "csharp-version": "6" },
        // C# 12 is the newest version that .NET 8 supports.
        { "csharp-version": "12" },
        { density: "dense" },
        { "number-type": "decimal" },
        ["fractional-bounds.schema", { "number-type": "decimal" }],
        { "any-type": "dynamic" },
    ],
    sourceFiles: ["src/language/CSharp/index.ts"],
};

export const CSharpLanguageRecords: Language = {
    ...CSharpLanguage,
    rendererOptions: {
        ...CSharpLanguage.rendererOptions,
        "csharp-version": "12",
        "use-records": "true",
    },
};

export const CSharpLanguageSystemTextJson: Language = {
    name: "csharp",
    base: "test/fixtures/csharp-SystemTextJson",
    // https://github.com/dotnet/cli/issues/1582
    setupCommand: "dotnet restore -p:CheckEolTargetFramework=false --no-cache",
    // Build once per generated program instead of letting "dotnet run"
    // re-evaluate the build for every sample.  Warnings are errors because
    // generated code must compile without them.
    compileCommand:
        "dotnet build --no-restore -warnaserror -p:CheckEolTargetFramework=false",
    runCommand(sample: string) {
        return `dotnet bin/Debug/net8.0/test.dll "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: [],
    allowMissingNull: false,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "strict-optional",
        "date-time",
        "integer-string",
        "bool-string",
        "uuid",
        "minmax",
        "minmaxInteger",
        "minmaxlength",
        "integer",
    ],
    output: "QuickType.cs",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [
        "optional-property.schema",
        // The following skips are pre-existing System.Text.Json renderer issues,
        // found when first enabling the schema fixture for this language:
        // minmaxlength.schema, optional-constraints.schema, and
        // optional-const-ref.schema used to be skipped here because the
        // generated converters triggered CS8602 warnings, which "dotnet
        // run" prints to stdout, breaking the JSON comparison.  The
        // generated code now suppresses CS8602 alongside the other NRT
        // pragmas, so they run.  (Their .fail.<feature>.json samples are
        // not exercised because this fixture doesn't declare the minmax,
        // minmaxlength, or pattern features.)
    ],
    rendererOptions: {
        "check-required": "true",
        framework: "SystemTextJson",
        "csharp-version": "8",
    },
    quickTestRendererOptions: [
        { "array-type": "list" },
        // These keep the code paths of the older language versions covered.
        { "csharp-version": "5" },
        { "csharp-version": "6" },
        // C# 12 is the newest version that .NET 8 supports.
        { "csharp-version": "12" },
        { density: "dense" },
        { "number-type": "decimal" },
        ["fractional-bounds.schema", { "number-type": "decimal" }],
        { "any-type": "dynamic" },
        // Suppressing the DateOnly/TimeOnly converters (for pre-.NET 6
        // targets) must still produce compiling, round-tripping code.
        ["unions.json", { "dateonly-timeonly-converters": "false" }],
    ],
    sourceFiles: ["src/language/CSharp/index.ts"],
};

// C# 15 needs .NET 11, so it has its own project.
const cSharp15 = {
    base: "test/fixtures/csharp-15",
    runCommand(sample: string) {
        return `dotnet bin/Debug/net11.0/test.dll "${sample}"`;
    },
    quickTestRendererOptions: [],
};

export const CSharp15Language: Language = {
    ...CSharpLanguageSystemTextJson,
    ...cSharp15,
    rendererOptions: {
        ...CSharpLanguageSystemTextJson.rendererOptions,
        "csharp-version": "15",
        "use-records": "true",
    },
};

export const CSharp15LanguageNewtonsoft: Language = {
    ...CSharpLanguage,
    ...cSharp15,
    rendererOptions: {
        ...CSharpLanguage.rendererOptions,
        "csharp-version": "15",
        "use-records": "false",
    },
};

export const FSharpLanguage: Language = {
    name: "fsharp",
    base: "test/fixtures/fsharp",
    setupCommand: "dotnet restore -p:CheckEolTargetFramework=false --no-cache",
    // Warnings are errors because generated code must compile without them.
    compileCommand:
        "dotnet build --no-restore -warnaserror -p:CheckEolTargetFramework=false",
    runCommand(sample: string) {
        return `dotnet bin/Debug/net8.0/test.dll "${sample}"`;
    },
    diffViaSchema: true,
    // These only differ in names.
    skipDiffViaSchema: [],
    allowMissingNull: true,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "strict-optional",
        "date-time",
        "date",
        "uuid",
        "integer",
    ],
    output: "QuickType.fs",
    topLevel: "TopLevel",
    skipJSON: [],
    // Optional properties accept `null`, because both are `None`.
    skipSchema: ["optional-property.schema"],
    rendererOptions: {},
    quickTestRendererOptions: [{ "array-type": "array" }],
    sourceFiles: ["src/language/FSharp/index.ts"],
};

export const LeanLanguage: Language = {
    name: "lean",
    base: "test/fixtures/lean",
    // Compiling checks the proofs. Unfinished proofs are warnings, which are
    // errors here, and `CheckProofs.lean` makes sure that nothing was assumed.
    compileCommand:
        "lean -DwarningAsError=true -DautoImplicit=false -o TopLevel.olean TopLevel.lean && LEAN_PATH=. lean CheckProofs.lean",
    runCommand(sample: string) {
        return `LEAN_PATH=. lean --run main.lean "${sample}"`;
    },
    diffViaSchema: true,
    // These only differ in names.
    skipDiffViaSchema: ["keywords.json", "nst-test-suite.json"],
    allowMissingNull: true,
    features: ["enum", "union", "no-defaults", "strict-optional", "integer"],
    output: "TopLevel.lean",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [],
    rendererOptions: {},
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/Lean/index.ts"],
};

export const OCamlLanguage: Language = {
    name: "ocaml",
    base: "test/fixtures/ocaml",
    // The warnings that Dune enables for development are errors, because
    // generated code must compile without them.
    compileCommand:
        "ocamlfind ocamlopt -package yojson -linkpkg -strict-sequence -w @1..3@5..28@30..39@43@46..47@49..57@61..62@67@69-40-41-42-44-45-48-58-59-60-66-70 TopLevel.ml main.ml -o main",
    runCommand(sample: string) {
        return `./main "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: [],
    allowMissingNull: true,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "strict-optional",
        "integer",
    ],
    output: "TopLevel.ml",
    topLevel: "TopLevel",
    skipJSON: [],
    // Optional properties accept `null`, because both are `None`.
    skipSchema: ["optional-property.schema"],
    rendererOptions: {},
    quickTestRendererOptions: [{ "array-type": "array" }],
    sourceFiles: ["src/language/OCaml/index.ts"],
};

export const JavaLanguage: Language = {
    name: "java",
    base: "test/fixtures/java",
    // Maven only fetches the dependencies.  Calling javac directly is much
    // faster than packaging a shaded jar for every generated program.
    setupCommand: "mvn dependency:copy-dependencies",
    compileCommand: "./build.sh",
    runCommand(sample: string) {
        return `java -cp "classes:target/dependency/*" io.quicktype.App "${sample}"`;
    },
    // FIXME: implement comparing multiple files
    diffViaSchema: false,
    skipDiffViaSchema: [],
    allowMissingNull: false,
    // No "discriminated-union", because missing properties are not an error.
    features: ["enum", "union", "uuid", "date-time", "integer"],
    output: "src/main/java/io/quicktype/TopLevel.java",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: ["optional-property.schema"],
    rendererOptions: {},
    // The default is array-type=list; this keeps the T[] code path
    // covered.
    quickTestRendererOptions: [
        { "array-type": "array" },
        ["date-time-map.schema", { "datetime-provider": "legacy" }],
        ["date-or-object.json", { "datetime-provider": "legacy" }],
    ],
    sourceFiles: ["src/language/Java/index.ts"],
};

export const JavaLanguageWithLegacyDateTime: Language = {
    ...JavaLanguage,
    skipSchema: [
        ...JavaLanguage.skipSchema,
        // `Date` can't tell a time from a date in a union of the two.
        "date-time.schema",
    ],
    skipJSON: [
        ...(JavaLanguage.skipJSON !== undefined ? JavaLanguage.skipJSON : []),
    ],
    rendererOptions: { "datetime-provider": "legacy" },
    quickTestRendererOptions: [{ "array-type": "array" }],
};

export const JavaLanguageWithLombok: Language = {
    ...JavaLanguage,
    base: "test/fixtures/java-lombok",
    skipJSON: [],
    quickTestRendererOptions: [{ "array-type": "array", lombok: "true" }],
};

export const PythonLanguage: Language = {
    name: "python",
    base: "test/fixtures/python",
    compileCommand: "mypy quicktype.py",
    runCommand(sample: string) {
        return `./run.sh main.py "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: ["keywords.json"],
    allowMissingNull: true,
    features: [
        "discriminated-union",
        "untagged-union",
        "enum",
        "union",
        "no-defaults",
        "date-time",
        "integer-string",
        "bool-string",
        "uuid",
        "integer",
        "strict-optional",
        "minmax",
        "minmaxInteger",
        "minmaxitems",
        "minmaxlength",
        "pattern",
    ],
    output: "quicktype.py",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: ["optional-property.schema"],
    rendererOptions: {},
    quickTestRendererOptions: [
        [
            "simple-object.json",
            { "python-version": "3.5", "pydantic-base-model": "true" },
        ],
        ["keyword-enum.schema", { "nice-property-names": "false" }],

        // The default is "3.10"; keep the older feature sets covered.
        { "python-version": "3.5" },
        { "python-version": "3.6" },
        { "python-version": "3.7" },
        { "python-version": "3.9" },
        { "pydantic-base-model": "true" },
        ["pydantic-member-names.schema", { "pydantic-base-model": "true" }],
    ],
    sourceFiles: ["src/language/Python/index.ts"],
};

export const RustLanguage: Language = {
    name: "rust",
    base: "test/fixtures/rust",
    runCommand(sample: string) {
        return `RUST_THREADS=1 cargo run --jobs 1 -- "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: ["bug427.json", "keywords.json", "recursive.json"],
    allowMissingNull: false,
    features: [
        "enum",
        "union",
        "discriminated-union",
        "no-defaults",
        "integer",
    ],
    output: "module_under_test.rs",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: ["optional-property.schema"],
    rendererOptions: {},
    quickTestRendererOptions: [
        { density: "dense" },
        { visibility: "crate" },
        // The pre-flip defaults: private fields without Debug/Clone
        // derives, kept covered after the defaults changed.
        {
            visibility: "private",
            "derive-debug": "false",
            "derive-clone": "false",
        },
        // Exercise the integer-type option against schemas with integer
        // bounds.  force-i32 is pinned to a schema whose sample values
        // all fit in i32 so the round-trip still succeeds.
        ["integer-type.schema", { "integer-type": "conservative" }],
        ["integer-type.schema", { "integer-type": "force-i64" }],
        ["minmax-integer.schema", { "integer-type": "force-i32" }],
    ],
    sourceFiles: ["src/language/Rust/index.ts"],
};

export const ZigLanguage: Language = {
    name: "zig",
    base: "test/fixtures/zig",
    compileCommand: "zig fmt --check TopLevel.zig && zig build-exe main.zig",
    runCommand(sample: string) {
        return `./main "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: [],
    allowMissingNull: false,
    features: [
        "enum",
        "union",
        "discriminated-union",
        "no-defaults",
        "integer",
        "strict-optional",
    ],
    output: "TopLevel.zig",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [
        // `std.json` also accepts the number of an enum case.
        "enum.schema",
        // Optional properties accept `null`.
        "optional-property.schema",
    ],
    rendererOptions: {},
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/Zig/index.ts"],
};

export const BloodLanguage: Language = {
    name: "blood",
    base: "test/fixtures/blood",
    compileCommand: "blood build --dev -o quicktype-test",
    runCommand(sample: string) {
        return `./quicktype-test "${sample}"`;
    },
    diffViaSchema: true,
    // These only differ in names and declaration order.
    skipDiffViaSchema: ["keywords.json"],
    allowMissingNull: false,
    features: [
        "enum",
        "union",
        "discriminated-union",
        "no-defaults",
        "integer",
    ],
    output: "quicktype.blood",
    topLevel: "TopLevel",
    skipJSON: [
        // std.Json doesn't allow empty property names.
        "blns-object.json",
        "identifiers.json",
        "nst-test-suite.json",
        "simple-identifiers.json",
    ],
    skipSchema: [
        // Deriving std.Json for a struct with this many fields exceeds the
        // compiler's step budget.
        "keyword-unions.schema",
        // Derived std.Json decoders accept a missing key for every `Option`.
        "optional-property.schema",
    ],
    rendererOptions: {},
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/Blood/index.ts"],
};

export const OpenAPILanguage: Language = {
    name: "openapi",
    base: "test/fixtures/openapi",
    runCommand(sample: string) {
        return `node main.js "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: [],
    allowMissingNull: false,
    features: [...JSONSchemaLanguage.features, "discriminated-union"],
    output: "TopLevel.yaml",
    topLevel: "TopLevel",
    skipJSON: [
        "proto-property.json", // Ajv ignores schemas for properties named `__proto__`
    ],
    skipSchema: [],
    rendererOptions: {},
    quickTestRendererOptions: [{ format: "json" }],
    sourceFiles: ["src/language/OpenAPI/index.ts"],
};

export const OpenAPI30Language: Language = {
    ...OpenAPILanguage,
    rendererOptions: { "openapi-version": "3.0" },
    quickTestRendererOptions: [],
};

export const ProtobufLanguage: Language = {
    name: "protobuf",
    base: "test/fixtures/protobuf",
    compileCommand:
        "python3 -m grpc_tools.protoc -I. --include_imports --include_source_info --descriptor_set_out=quicktype.pb quicktype.proto",
    runCommand(sample: string) {
        return `python3 main.py "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: [],
    // Protobuf can't tell apart an absent value from `null`.
    allowMissingNull: true,
    features: [
        "enum",
        "union",
        "discriminated-union",
        "no-defaults",
        "integer",
        "date-time",
    ],
    output: "quicktype.proto",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [
        // These rely on rejecting `null` for something that can be absent.
        "date-time.schema",
        "optional-property.schema",
    ],
    rendererOptions: {},
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/Protobuf/index.ts"],
};

export const CrystalLanguage: Language = {
    name: "crystal",
    base: "test/fixtures/crystal",
    compileCommand: "crystal build -o quicktype main.cr",
    runCommand(sample: string) {
        return `./quicktype "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: ["keywords.json", "bug427.json", "recursive.json"],
    allowMissingNull: true,
    features: ["discriminated-union", "union", "no-defaults", "integer"],
    output: "TopLevel.cr",
    topLevel: "TopLevel",
    skipJSON: [
        "blns-object.json",
        "identifiers.json",
        "simple-identifiers.json",
        "nst-test-suite.json",
    ],
    skipSchema: ["optional-property.schema"],
    rendererOptions: {},
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/Crystal/index.ts"],
};

export const RubyLanguage: Language = {
    name: "ruby",
    base: "test/fixtures/ruby",
    setupCommand: "bundle install",
    compileCommand: "true",
    runCommand(sample: string) {
        return `bundle exec main.rb "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: [
        "keywords.json",
        "nst-test-suite.json",
        "recursive.json",
        "combinations3.json",
        "bug427.json",
        "bug863.json",
        "kitchen-sink.json",
    ],
    allowMissingNull: true,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "integer",
        "minmax",
        "minmaxInteger",
        "minmaxlength",
        "minmaxitems",
        "pattern",
        "strict-optional",
        "uuid",
        "date-time",
    ],
    output: "TopLevel.rb",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [],
    rendererOptions: {},
    quickTestRendererOptions: [
        // Unions can't round-trip with these: coercion makes a number valid
        // as a string, and without strictness every member is valid.
        ["simple-object.json", { strictness: "coercible" }],
        ["direct-recursive.json", { strictness: "none" }],
        ["pokedex.json", { namespace: "QuickType" }],
    ],
    sourceFiles: ["src/language/ruby/index.ts"],
};

export const SorbetLanguage: Language = {
    name: "sorbet",
    base: "test/fixtures/sorbet",
    setupCommand: "bundle install",
    // `main.rb` is the driver, which only depends on the generated code.
    compileCommand: "bundle exec srb tc --no-config TopLevel.rb",
    runCommand(sample: string) {
        return `bundle exec ruby main.rb "${sample}"`;
    },
    diffViaSchema: true,
    // These only differ in names.
    skipDiffViaSchema: [
        "keywords.json",
        "combinations2.json",
        "nst-test-suite.json",
        "recursive.json",
        "combinations3.json",
        "bug427.json",
        "bug863.json",
        "kitchen-sink.json",
    ],
    allowMissingNull: true,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "integer",
        "date-time",
        "date",
        "strict-optional",
    ],
    output: "TopLevel.rb",
    topLevel: "TopLevel",
    skipJSON: [],
    // Optional properties accept `null`, because both are `nil`.
    skipSchema: ["optional-property.schema"],
    rendererOptions: {},
    quickTestRendererOptions: [["pokedex.json", { namespace: "Quick::Type" }]],
    sourceFiles: ["src/language/Sorbet/index.ts"],
};

export const JuliaLanguage: Language = {
    name: "julia",
    base: "test/fixtures/julia",
    setupCommand:
        "julia --project=. -e 'using Pkg; Pkg.instantiate(); Pkg.precompile()'",
    // Tests are much faster without optimizations.
    runCommand(sample: string) {
        return `julia --project=. -O0 --compile=min main.jl "${sample}"`;
    },
    diffViaSchema: true,
    // These only differ in names.
    skipDiffViaSchema: [
        "bug427.json",
        "bug863.json",
        "keywords.json",
        "kitchen-sink.json",
        "nst-test-suite.json",
    ],
    allowMissingNull: true,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "strict-optional",
        "date",
        "uuid",
        "integer",
    ],
    output: "TopLevel.jl",
    topLevel: "TopLevel",
    skipJSON: [],
    // Optional properties accept `null`, because both are `nothing`.
    skipSchema: ["optional-property.schema"],
    rendererOptions: {},
    quickTestRendererOptions: [["pokedex.json", { namespace: "QuickType" }]],
    sourceFiles: ["src/language/Julia/index.ts"],
};

export const LuaLanguage: Language = {
    name: "lua",
    base: "test/fixtures/lua",
    // Checks the annotations, and that `main.lua` uses the code correctly.
    compileCommand: 'lua-language-server --check="$PWD" --checklevel=Hint',
    runCommand(sample: string) {
        return `lua5.4 main.lua "${sample}"`;
    },
    diffViaSchema: true,
    // These only differ in names.
    skipDiffViaSchema: [
        "keywords.json",
        "combinations2.json",
        "nst-test-suite.json",
        "recursive.json",
        "combinations3.json",
        "bug427.json",
        "bug863.json",
        "kitchen-sink.json",
    ],
    allowMissingNull: true,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "strict-optional",
        "integer",
    ],
    output: "TopLevel.lua",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [],
    rendererOptions: {},
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/Lua/index.ts"],
};

export const GoLanguage: Language = {
    name: "golang",
    base: "test/fixtures/golang",
    runCommand(sample: string) {
        return `go run main.go quicktype.go < "${sample}"`;
    },
    diffViaSchema: true,
    roundtripViaSchema: true,
    skipDiffViaSchema: ["bug427.json", "nbl-stats.json"],
    allowMissingNull: false,
    // No "discriminated-union", because missing properties are not an error.
    features: ["enum", "union", "integer"],
    output: "quicktype.go",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: ["optional-property.schema"],
    rendererOptions: {},
    quickTestRendererOptions: [
        // Runs against the expected-output file
        // `omit-empty.out.omit-empty.json`, which asserts that nullable
        // fields preserve null instead of being omitted.
        ["omit-empty.json", { "omit-empty": "true" }],
        ["nullable-optional-one-of.schema", { "omit-empty": "true" }],
        ["enum.schema", { "enum-type-name-suffix": "true" }],
    ],
    sourceFiles: ["src/language/Golang/index.ts"],
};

/* The dependencies are checked into deps/, so that the tests don't depend on
 * downloads, and included via -isystem so that generated cross-file includes
 * must be quoted includes (resolved relative to the including file): a
 * generated `#include <TopLevel.h>` fails to compile.  They are unmodified:
 *   cJSON: github.com/DaveGamble/cJSON, v1.7.15
 *   list: github.com/joelguittet/c-list, b84ac6cd
 *   hashtable: github.com/joelguittet/c-hashtable, 05d5d741 */

function cJSONRunCommand(sample: string): string {
    return `valgrind --leak-check=full --show-leak-kinds=all --track-origins=yes --error-exitcode=1 ./quicktype "${sample}"`;
}

export const CJSONLanguage: Language = {
    name: "cjson",
    base: "test/fixtures/cjson",
    /* second.c is a second translation unit including TopLevel.h; it verifies
     * that the generated header/source split supports multi-TU builds. */
    compileCommand:
        "gcc -O0 -o quicktype -isystem deps deps/cJSON.c deps/hashtable.c deps/list.c main.c second.c TopLevel.c -lpthread",
    runCommand: cJSONRunCommand,
    diffViaSchema: true,
    skipDiffViaSchema: [
        /* Enum constants are different when generating with schema */
        /* Member names are different when generating with schema */
        "bug427.json",
        "keywords.json",
    ],
    allowMissingNull: false,
    features: [
        "discriminated-union",
        "minmax",
        "minmaxInteger",
        "minmaxitems",
        "minmaxlength",
        "pattern",
        "enum",
        "union",
        "no-defaults",
        "strict-optional",
        "integer",
    ],
    output: "TopLevel.h",
    topLevel: "TopLevel",
    skipJSON: [
        /* cJSON is not able to parse input with special characters */
        "nst-test-suite.json",
        /* Union with no name in nullable Array in Array is not supported */
        "combinations1.json",
        "combinations3.json",
        /* Map in Array in TopLevel is not supported (for the current implementation, can be added later, need recursivity) */
        "combinations2.json",
    ],
    skipSchema: [
        /* Enum as TopLevel is not supported */
        "top-level-enum.schema",
        /* Union, Map and Arrays with invalid types are not checked (for the current implementation, can be added later, should abord parsing and return NULL) */
        ...skipsMapValueValidation.filter(
            (schema) =>
                schema !== "go-schema-pattern-properties.schema" &&
                schema !== "unevaluated-properties.schema",
        ),
        /* Required properties absent are not checked (for the current implementation, can be added later, should abord parsing and return NULL) */
        /* Pure Any type not supported (for the current implementation, can be added later, should manage a callback to provide the final application a way to handle it at parsing and creation of cJSON) */
        /* Class elements with invalid type are not checked (for the current implementation, can be added later, should abord parsing and return NULL) */
        ...skipsUntypedUnions.filter(
            (schema) => schema !== "class-map-union.schema",
        ),
    ],
    rendererOptions: { "header-only": "false" },
    quickTestRendererOptions: [
        { "source-style": "single-source", "header-only": "false" },
    ],
    sourceFiles: ["src/language/CJSON/index.ts"],
};

/* Minimal fixtures covering the remaining source-style / header-only mode
 * combinations on a single complex input (enums, unions, many classes).
 * They share the cjson driver directory and setup. */

/* Default options: single-source, header-only.  Single translation unit,
 * no generated TopLevel.c — the pre-existing output mode. */
export const CJSONDefaultLanguage: Language = {
    name: "cjson",
    base: "test/fixtures/cjson",
    compileCommand:
        "gcc -O0 -o quicktype -isystem deps deps/cJSON.c deps/hashtable.c deps/list.c main.c -lpthread",
    runCommand: cJSONRunCommand,
    diffViaSchema: false,
    skipDiffViaSchema: [],
    allowMissingNull: false,
    features: ["minmaxitems"],
    output: "TopLevel.h",
    topLevel: "TopLevel",
    includeJSON: ["nbl-stats.json"],
    skipSchema: ["integer-before-number.schema"], // Python-specific union-order regression.
    rendererOptions: {},
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/CJSON/index.ts"],
};

/* Multi-source, header-only.  One header per type; still a single
 * translation unit, since header-only output defines functions in the
 * headers and cannot link from multiple translation units. */
export const CJSONMultiHeaderLanguage: Language = {
    name: "cjson",
    base: "test/fixtures/cjson",
    compileCommand:
        "gcc -O0 -o quicktype -isystem deps deps/cJSON.c deps/hashtable.c deps/list.c main.c -lpthread",
    runCommand: cJSONRunCommand,
    diffViaSchema: false,
    skipDiffViaSchema: [],
    allowMissingNull: false,
    features: [],
    output: "TopLevel.h",
    topLevel: "TopLevel",
    includeJSON: ["nbl-stats.json"],
    skipSchema: ["integer-before-number.schema"], // Python-specific union-order regression.
    rendererOptions: { "source-style": "multi-source" },
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/CJSON/index.ts"],
};

/* Multi-source, split header/source pairs.  The wildcard picks up main.c,
 * second.c and every generated .c file; linking the two translation units
 * verifies the core promise of the split mode (issue #2617). */
export const CJSONMultiSplitLanguage: Language = {
    name: "cjson",
    base: "test/fixtures/cjson",
    compileCommand:
        "gcc -O0 -o quicktype -isystem deps deps/cJSON.c deps/hashtable.c deps/list.c *.c -lpthread",
    runCommand: cJSONRunCommand,
    diffViaSchema: false,
    skipDiffViaSchema: [],
    allowMissingNull: false,
    features: [],
    output: "TopLevel.h",
    topLevel: "TopLevel",
    includeJSON: ["nbl-stats.json"],
    skipSchema: ["integer-before-number.schema"], // Python-specific union-order regression.
    rendererOptions: {
        "source-style": "multi-source",
        "header-only": "false",
    },
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/CJSON/index.ts"],
};

export const CPlusPlusLanguage: Language = {
    name: "cplusplus",
    base: "test/fixtures/cplusplus",
    // json.hpp is github.com/nlohmann/json, 87df1d67, unmodified.  It is checked
    // in, so that the tests don't depend on downloads.
    compileCommand:
        "g++ -O0 -o quicktype -std=c++17 -Werror=unused-parameter main.cpp",
    runCommand(sample: string) {
        return `./quicktype "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: ["bug427.json", "keywords.json"],
    allowMissingNull: false,
    features: [
        "discriminated-union",
        "minmax",
        "minmaxInteger",
        "minmaxlength",
        "pattern",
        "enum",
        "union",
        "no-defaults",
        "integer",
        "minmaxitems",
        "strict-optional",
        "uuid",
        "date-time",
    ],
    output: "quicktype.hpp",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [],
    rendererOptions: {},
    quickTestRendererOptions: [
        [
            "nested-objects.json",
            { "type-style": "original-case", "member-style": "original-case" },
        ],
        ["simple-object.json", { "member-style": "pascal-case" }],
        ["list.json", { wstring: "use-wstring" }],
        ["number-map.json", { wstring: "use-wstring" }],
        ["uuids.json", { wstring: "use-wstring" }],

        { "code-format": "with-struct" },
        // bug2521.json has an optional string, exercising UTF conversion
        // through std::optional.
        ["bug2521.json", { wstring: "use-wstring" }],
        { "const-style": "east-const" },
        // The default is boost=false (C++17); this keeps the boost code
        // path covered.  unions.json exercises nulls inside unions, where
        // the boost and std optional/variant code paths differ.
        ["unions.json", { boost: "true" }],
        ["pokedex.json", { boost: "true" }],
        ["optional-any.schema", { "hide-null-optional": "true" }],
    ],
    sourceFiles: ["src/language/CPlusPlus/index.ts"],
};

export const CPlusPlusMultiSourceLanguage: Language = {
    ...CPlusPlusLanguage,
    includeJSON: ["pokedex.json"],
    rendererOptions: { "source-style": "multi-source" },
    quickTestRendererOptions: [],
};

export const ElmLanguage: Language = {
    name: "elm",
    base: "test/fixtures/elm",
    // Compiling `Warmup.elm` once up front downloads and builds all package
    // dependencies into the shared ELM_HOME cache; elm corrupts its shared
    // package cache when parallel compiles race on a cold cache (still
    // reproducible with elm 0.19.2).
    setupCommand: "rm -rf elm-stuff && elm make Warmup.elm --output=/dev/null",
    // The retry after clearing elm-stuff works around the compiler's flaky
    // per-project cache locking ("d.dat: withBinaryFile: resource busy",
    // elm/compiler#2258), which strikes under heavy parallel load.
    compileCommand:
        "elm make Main.elm --output elm.js || (rm -rf elm-stuff && elm make Main.elm --output elm.js)",
    runCommand(sample: string) {
        return `node ./runner.js "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: ["identifiers.json", "keywords.json", "nbl-stats.json"],
    allowMissingNull: false,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "strict-optional",
        "integer",
        "minmax",
        "minmaxInteger",
        "minmaxitems",
        "minmaxlength",
    ],
    output: "QuickType.elm",
    topLevel: "QuickType",
    // Elm type aliases cannot be recursive, so all inputs that produce
    // recursive types must be skipped.
    skipJSON: [
        // Elm's JSON encoder loses properties named `__proto__`.
        "proto-property.json",

        "recursive.json", // recursion
        "direct-recursive.json", // recursion
        "bug427.json", // recursion
        "bug790.json", // recursion
        "list.json", // recursion
    ],
    skipSchema: [
        "union-list.schema", // recursion
        "list.schema", // recursion
        "ref-remote.schema", // recursion
        "mutually-recursive.schema", // recursion
        "postman-collection.schema", // recursion
        "vega-lite.schema", // recursion
        "simple-ref.schema", // recursion
        "recursive-union-flattening.schema", // recursion
        "untagged-union-recursive.schema", // recursion
        "rust-cycle-breaker-union.schema", // recursion
        "recursive-any.schema", // recursion
        "recursive-date-time.schema", // recursion
    ],
    rendererOptions: {},
    // `list` is the default now; keep the `Array` code path covered.
    quickTestRendererOptions: [{ "array-type": "array" }],
    sourceFiles: ["src/language/Elm/index.ts"],
};

export const GleamLanguage: Language = {
    name: "gleam",
    base: "test/fixtures/gleam",
    setupCommand: "gleam build",
    // `gleam format` only has one style, which generated code must follow.
    compileCommand: "gleam build && gleam format --check src/",
    runCommand(sample: string) {
        return `gleam run -- "${sample}"`;
    },
    diffViaSchema: true,
    // These inputs name types/fields/enum cases differently on the JSON and
    // JSON-Schema paths (e.g. `link_type` vs `link_link_type`, enum case
    // `Leaddatum` vs `Purple`); the generated Gleam is correct either way but
    // not byte-identical. Every diffViaSchema language skips this class.
    skipDiffViaSchema: [
        "bug427.json",
        "keywords.json",
        "nbl-stats.json",
        "recursive.json",
    ],
    allowMissingNull: true,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "strict-optional",
        "integer",
    ],
    output: "src/quicktype.gleam",
    topLevel: "TopLevel",
    skipJSON: [
        // A 277-character JSON key becomes a Gleam identifier of similar length,
        // which the Erlang backend emits as an Erlang variable of the same
        // length. Erlang's scanner interns variable names as atoms, capped at
        // 255 characters, so erlc rejects it with "illegal var". `gleam check`
        // passes; only `gleam build` fails. Reproduces with any key over ~255
        // characters, independent of its contents.
        "blns-object.json",
    ],
    skipSchema: [
        // ~17k-line generated module; the gleam compiler segfaults checking it.
        "keyword-unions.schema",
    ],
    rendererOptions: {},
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/Gleam/index.ts"],
};

export const SwiftLanguage: Language = {
    name: "swift",
    base: "test/fixtures/swift",
    compileCommand: "swiftc -o quicktype main.swift quicktype.swift",
    compileCommandForOptions(options) {
        return options.sendable === "true"
            ? "swiftc -swift-version 6 -o quicktype main.swift quicktype.swift"
            : undefined;
    },
    runCommand(sample: string) {
        return `./quicktype "${sample}"`;
    },
    diffViaSchema: true,
    roundtripViaSchema: true,
    skipDiffViaSchema: ["bug427.json", "blns-object.json", "keywords.json"],
    allowMissingNull: true,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "date-time",
        "uuid",
        "integer",
    ],
    output: "quicktype.swift",
    topLevel: "TopLevel",
    skipJSON: [
        // Doesn't seem to work on Linux, works on MacOS
        "nst-test-suite.json",
    ],
    skipSchema: ["optional-property.schema"],
    rendererOptions: { "support-linux": "true" },
    quickTestRendererOptions: [
        [
            "simple-object.json",
            { "struct-or-class": "class", protocol: "hashable" },
        ],
        ["empty-object.schema", { "access-level": "public" }],
        ["empty-object.schema", { "struct-or-class": "class" }],

        { "mutable-properties": "true" },
        { "coding-keys-protocol": "CaseIterable" },
        ["simple-object.json", { "coding-keys-protocol": "CaseIterable" }],
        { "support-linux": "false" },
        { "coding-keys": "false" },
        { "struct-or-class": "class" },
        { sendable: "true" },
        ["keywords.json", { sendable: "true" }],
        { sendable: "true", "struct-or-class": "class" },
        ["recursive-any.schema", { sendable: "true" }],
        [
            "simple-object.json",
            { "struct-or-class": "class", "final-classes": "true" },
        ],
        { "struct-or-class": "class", "final-classes": "true" },
        // The default is density=normal; this keeps the dense code path
        // covered.
        { density: "dense" },
        { "access-level": "internal" },
        { "access-level": "public" },
        { protocol: "equatable" },
        ["keywords.json", { protocol: "equatable" }],
        ["simple-object.json", { protocol: "hashable" }],
        { protocol: "hashable" },
        [
            "keywords.json",
            { "struct-or-class": "class", "objective-c-support": "true" },
        ],
    ],
    sourceFiles: ["src/language/Swift/index.ts"],
};

export const SwiftSendableObjectiveCSupportLanguage: Language = {
    ...SwiftLanguage,
    compileCommand: "node verify-sendable.cjs",
    compileCommandForOptions: undefined,
    diffViaSchema: false,
    includeJSON: ["pokedex.json", "combinations1.json"],
    rendererOptions: {
        ...SwiftLanguage.rendererOptions,
        sendable: "true",
        "struct-or-class": "class",
        "objective-c-support": "true",
    },
    quickTestRendererOptions: [
        ["pokedex.json", { "struct-or-class": "struct" }],
    ],
    runCommand: undefined,
};

export const ObjectiveCLanguage: Language = {
    name: "objective-c",
    base: "test/fixtures/objective-c",
    compileCommand: "clang -Werror -framework Foundation *.m -o test",
    runCommand(sample: string) {
        return `cp "${sample}" sample.json && ./test sample.json`;
    },
    diffViaSchema: false,
    skipDiffViaSchema: [],
    allowMissingNull: true,
    features: [
        "enum",
        "integer",
        "minmax",
        "minmaxInteger",
        "minmaxitems",
        "pattern",
        "minmaxlength",
        "no-defaults",
        "strict-optional",
        "uuid",
        "date-time",
    ],
    output: "QTTopLevel.m",
    topLevel: "QTTopLevel",
    skipJSON: [
        // Foundation drops BOM object keys during JSON decoding.
        "blns-object.json",
    ],
    skipSchema: ["optional-property.schema"],
    rendererOptions: { functions: "true" },
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/Objective-C/index.ts"],
};

export const TypeScriptLanguage: Language = {
    name: "typescript",
    base: "test/fixtures/typescript",
    // esbuild doesn't type-check, so compile explicitly to catch type errors
    // in the generated code
    compileCommand: `tsc -p . && ${bundleTypeScript}`,
    runCommand(sample: string) {
        return `node main.cjs "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: [],
    allowMissingNull: false,
    features: [
        "enum",
        "union",
        "discriminated-union",
        "untagged-union",
        "no-defaults",
        "strict-optional",
        "date-time",
        "integer",
        "pattern",
        "uuid",
        "minmaxitems",
        "minmaxlength",
        "minmax",
        "minmaxInteger",
    ],
    output: "TopLevel.ts",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [],
    rendererOptions: { "explicit-unions": "yes" },
    quickTestRendererOptions: [
        ["optional-union.json", { converters: "all-objects" }],

        { "raw-type": "any" },
        { "runtime-typecheck": "false" },
        { "runtime-typecheck-ignore-unknown-properties": "true" },
        { "nice-property-names": "true" },
        ["pokedex.json", { "prefer-types": "true" }],
        { "prefer-types": "true" },
        { "prefer-const-values": "true" },
        ["keywords.json", { "prefer-types": "true" }],
        { "acronym-style": "pascal" },
        { converters: "all-objects" },
        { readonly: "true" },
        ["number-map.json", { readonly: "true" }],
        ["class-with-additional.schema", { readonly: "true" }],
        // The default is prefer-unions=true; this keeps the TypeScript
        // enum code path covered.
        { "prefer-unions": "false" },
        { "prefer-unknown": "false" },
    ],
    sourceFiles: ["src/language/TypeScript/index.ts"],
};

export const JavaScriptLanguage: Language = {
    name: "javascript",
    base: "test/fixtures/javascript",
    runCommand(sample: string) {
        return `node main.js "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: [],
    allowMissingNull: false,
    features: [
        "discriminated-union",
        "untagged-union",
        "enum",
        "union",
        "no-defaults",
        "strict-optional",
        "date-time",
        "integer",
        "pattern",
        "uuid",
        "minmaxitems",
        "minmaxlength",
        "minmax",
        "minmaxInteger",
    ],
    output: "TopLevel.js",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [],
    rendererOptions: {},
    quickTestRendererOptions: [
        ["optional-union.json", { converters: "all-objects" }],

        { "raw-type": "any" },
        { "runtime-typecheck": "false" },
        { "runtime-typecheck-ignore-unknown-properties": "true" },
        { converters: "top-level" },
        ["nested-objects.json", { converters: "all-objects" }],
    ],
    sourceFiles: ["src/language/JavaScript/index.ts"],
};

export const JavaScriptPropTypesLanguage: Language = {
    name: "javascript-prop-types",
    base: "test/fixtures/javascript-prop-types",
    setupCommand: "npm install",
    runCommand(sample: string) {
        return `node main.js "${sample}"`;
    },
    copyInput: true,
    diffViaSchema: false,
    skipDiffViaSchema: [],
    allowMissingNull: false,
    // No "discriminated-union", because missing properties are not an error.
    features: [
        "enum",
        "union",
        "integer",
        "date-time",
        "minmaxlength",
        "minmax",
        "minmaxInteger",
        "minmaxitems",
        "pattern",
        "uuid",
        "strict-optional",
        "no-defaults",
    ],
    output: "toplevel.js",
    topLevel: "TopLevel",
    skipJSON: [
        // Loses properties named `__proto__`.
        "proto-property.json",
    ],
    skipSchema: ["optional-property.schema"],
    rendererOptions: { "module-system": "es6" },
    quickTestRendererOptions: [{ converters: "top-level" }],
    sourceFiles: ["src/language/JavaScriptPropTypes/index.ts"],
};

export const FlowLanguage: Language = {
    name: "flow",
    base: "test/fixtures/flow",
    runCommand(sample: string) {
        return `flow check 1>&2 && flow-node main.js "${sample}"`;
    },
    diffViaSchema: false,
    skipDiffViaSchema: [],
    allowMissingNull: false,
    features: [
        "discriminated-union",
        "untagged-union",
        "enum",
        "union",
        "no-defaults",
        "strict-optional",
        "date-time",
        "integer",
        "pattern",
        "uuid",
        "minmaxitems",
        "minmaxlength",
        "minmax",
        "minmaxInteger",
    ],
    output: "TopLevel.js",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [],
    rendererOptions: { "explicit-unions": "yes" },
    quickTestRendererOptions: [
        { "runtime-typecheck": "false" },
        { "runtime-typecheck-ignore-unknown-properties": "true" },
        { "nice-property-names": "true" },
        // Flow always renders enums as unions of string literals, so
        // this only asserts that the flipped default stays a no-op for
        // Flow output.
        { "prefer-unions": "false" },
        { "prefer-unknown": "false" },
        ["simple-object.json", { readonly: "true" }],
        ["number-map.json", { readonly: "true" }],
        ["class-with-additional.schema", { readonly: "true" }],
    ],
    sourceFiles: ["src/language/Flow/index.ts"],
};

export const Scala3Language: Language = {
    name: "scala3",
    base: "test/fixtures/scala3",
    runCommand(sample: string) {
        return `cp "${sample}" sample.json && ./run.sh`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: [
        "bug427.json",
        // Property names generated from JSON and JSON Schema can differ when
        // they collide with differently inferred class names.
        "blns-object.json",
        // These round-trip fine; the code generated via JSON Schema
        // orders one property differently (a pre-existing
        // alphabetization quirk around renamed keyword properties).
    ],
    allowMissingNull: true,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "integer",
        "date-time",
        "uuid",
    ],
    output: "TopLevel.scala",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [
        "optional-property.schema",
        // The generated case class exceeds the JVM's 254-parameter limit.
        "keyword-unions.schema",
    ],
    rendererOptions: { framework: "circe" },
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/Scala3/index.ts"],
};

export const Scala3UpickleLanguage: Language = {
    name: "scala3",
    base: "test/fixtures/scala3-upickle",
    runCommand(sample: string) {
        return `cp "${sample}" sample.json && ./run.sh`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: [
        "bug427.json",
        // Property names generated from JSON and JSON Schema can differ when
        // they collide with differently inferred class names.
        "blns-object.json",
        // These round-trip fine; the code generated via JSON Schema
        // orders one property differently (a pre-existing
        // alphabetization quirk around renamed keyword properties).
    ],
    allowMissingNull: true,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "integer",
        "strict-optional",
        "date-time",
        "uuid",
    ],
    output: "TopLevel.scala",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [
        "optional-property.schema",
        // The generated case class exceeds the JVM's 254-parameter limit.
        "keyword-unions.schema",
    ],
    rendererOptions: { framework: "upickle" },
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/Scala3/index.ts"],
};

export const Smithy4sLanguage: Language = {
    name: "smithy4a",
    base: "test/fixtures/smithy4s",
    runCommand(sample: string) {
        return `cp "${sample}" sample.json && ./run.sh`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: ["bug427.json", "keywords.json"],
    allowMissingNull: true,
    features: ["enum", "union", "no-defaults"],
    output: "TopLevel.scala",
    topLevel: "TopLevel",
    skipJSON: [
        // These tests have "_" as a param name. Scala can't do this?
        "blns-object.json",
        "identifiers.json",
        "simple-identifiers.json",
        "keywords.json",

        // these actually work as far as I can tell, but seem to fail because properties are sorted differently
        // I don't think they fail... but I can't figure out sorting so hey ho let's skip them
        "bug427.json",

        // Top level primitives... trivial,
        //  but annoying as it breaks compilation of the "Top Level" construct... which doesn't exist.
        // It's too much hassle to fix
        // and has no practical application in this context. Skip.
        "no-classes.json",

        // spaces in variables names doesn't seem to work
        "name-style.json",

        /*
I havea no idea how to encode these tests correctly.
*/
        "kitchen-sink.json",
        "combinations1.json",
        "combinations2.json",
        "combinations3.json",
        "combinations4.json",
        "unions.json",
        "php-mixed-union.json",
        "nst-test-suite.json",
    ],
    skipSchema: [
        "integer-before-number.schema", // Python-specific union-order regression.
    ],
    rendererOptions: { "just-types": "true" },
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/Smithy4s/index.ts"],
};

export const KotlinLanguage: Language = {
    name: "kotlin",
    base: "test/fixtures/kotlin",
    compileCommand: "./build.sh",
    runCommand(sample: string) {
        return `cp "${sample}" sample.json && ./run.sh`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: [
        // Kotlin infers a string for times with trailing zeros, because
        // `OffsetDateTime` drops them, but the schema says `date-time`.
        "real-world-values.json",
        "bug427.json",
        "keywords.json",
        // The two graphs disambiguate enum case names against different
        // proposed enum names, so cases such as `TypeRoad` become
        // `PropertiesTypeRoad`.  Both programs are correct.
    ],
    allowMissingNull: true,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "date-time",
        "integer",
        "minmax",
        "minmaxInteger",
        "minmaxlength",
        "minmaxitems",
        "pattern",
    ],
    output: "TopLevel.kt",
    topLevel: "TopLevel",
    skipJSON: [
        // Some odd property names prevent Klaxon from mapping to constructors
        // https://github.com/cbeust/klaxon/issues/146
        "blns-object.json",
        "identifiers.json",
        "simple-identifiers.json",
        // Klaxon cannot parse List<List<Enum | Union>>
        // https://github.com/cbeust/klaxon/issues/145
        // ... and List<List<List<List<Double>>>>: DefaultConverter throws
        // ClassCastException on the nested type parameter.
        // Klaxon has a hard time with null inside collections
        "combinations1.json",
        "combinations2.json",
        "combinations3.json",
        "combinations4.json",
        "unions.json",
        "php-mixed-union.json",
        "nst-test-suite.json",
        // Klaxon can't parse arrays nested more than two deep, or nested
        // arrays of date-times.
        "nested-arrays.json",
    ],
    skipSchema: [
        "optional-property.schema",
        // Very weird - the types are correct, but it can (de)serialize the string,
        // which is not represented in the types (implicit-class-array-union);
        // class-map-union: KlaxonException: Couldn't find a suitable constructor for class UnionValue to initialize with {}
        ...skipsUntypedUnions,
        // Deserializes an array where a union of two classes is expected
        // instead of rejecting it.
        "nested-intersection-union.schema",
        "class-with-additional.schema",
        ...skipsMapValueValidation,
        // IllegalArgumentException
        // KlaxonException: Need to extract inside
        "bool-string.schema",
        "integer-string.schema",
        "uuid.schema",
        // Klaxon rejects null in lists (issue 3632)
        "nullable-limited-strings.schema",
        // produces {"foo" : "java.lang.Object@48d61b48"}
        "any.schema",
        // KlaxonException: Couldn't find a suitable constructor for class UnionValue to initialize with {}
        "direct-union.schema",
        "string-containers.schema",
        // Some weird name collision
        "keyword-unions.schema",
    ],
    // The default framework is jackson; this fixture deliberately pins
    // klaxon so the Klaxon renderer keeps end-to-end coverage.
    rendererOptions: { framework: "klaxon" },
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/Kotlin/index.ts"],
};

export const KotlinJacksonLanguage: Language = {
    name: "kotlin",
    base: "test/fixtures/kotlin-jackson",
    compileCommand: "./build.sh",
    runCommand(sample: string) {
        return `./run.sh "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: [
        // Kotlin infers a string for times with trailing zeros, because
        // `OffsetDateTime` drops them, but the schema says `date-time`.
        "real-world-values.json",
        "bug427.json",
        "keywords.json",
        "blns-object.json",
        // TODO Investigate these
    ],
    allowMissingNull: true,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "strict-optional",
        "date-time",
        "integer",
        "minmaxitems",
        "minmax",
        "minmaxInteger",
        "minmaxlength",
        "pattern",
    ],
    output: "TopLevel.kt",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: ["optional-property.schema", "keyword-unions.schema"],
    rendererOptions: { framework: "jackson" },
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/Kotlin/index.ts"],
};

export const KotlinXLanguage: Language = {
    name: "kotlin",
    base: "test/fixtures/kotlinx",
    compileCommand: "./build.sh",
    runCommand(sample: string) {
        return `./run.sh "${sample}"`;
    },
    diffViaSchema: true,
    roundtripViaSchema: true,
    skipDiffViaSchema: [
        // Kotlin infers a string for times with trailing zeros, because
        // `OffsetDateTime` drops them, but the schema says `date-time`.
        "real-world-values.json",
        "blns-object.json",
        "bug427.json",
        "keywords.json",
        // TODO Investigate these
    ],
    allowMissingNull: true,
    // No "union": the kotlinx renderer emits unions as `JsonElement`, which
    // round-trips but accepts any value, so mistyped members aren't rejected.
    features: [
        "discriminated-union",
        "enum",
        "no-defaults",
        "date-time",
        "integer",
    ],
    output: "TopLevel.kt",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [
        "optional-property.schema",
        // Exceeds the JVM's 255-parameter limit when the
        // serialization plugin generates the synthesized constructors.
        "keyword-unions.schema",
    ],
    rendererOptions: { framework: "kotlinx" },
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/Kotlin/index.ts"],
};

export const DartLanguage: Language = {
    name: "dart",
    base: "test/fixtures/dart",
    compileCommandForOptions(options) {
        return options["use-freezed"] === "true" ||
            options["use-json-annotation"] === "true"
            ? "dart pub get && mkdir -p lib && cp TopLevel.dart lib/top_level.dart && sed -i.bak s/TopLevel.dart/top_level.dart/ parser.dart && dart pub run build_runner build --delete-conflicting-outputs && cp lib/top_level*.dart ."
            : undefined;
    },
    runCommand(sample: string) {
        return `dart --enable-experiment=non-nullable parser.dart "${sample}"`;
    },
    diffViaSchema: true,
    roundtripViaSchema: true,
    skipDiffViaSchema: ["keywords.json", "bug427.json", "bug863.json"],
    allowMissingNull: true,
    features: [
        "discriminated-union",
        "integer",
        "uuid",
        "no-defaults",
        "date-time",
        "strict-optional",
        "minmaxlength",
        "pattern",
        "minmax",
        "minmaxInteger",
        "enum",
        "minmaxitems",
    ],
    output: "TopLevel.dart",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: ["optional-property.schema"],
    rendererOptions: {},
    // The default is final-props=true; this keeps the mutable-property
    // code path covered.  The targeted from-map sample also verifies that
    // the fixture driver can keep calling the top-level JSON string helpers.
    quickTestRendererOptions: [
        ["empty-object.schema", { "copy-with": "true" }],

        { "final-props": "false" },
        ["simple-object.json", { "from-map": "true" }],
        { "from-map": "true" },
        { "copy-with": "true" },
        ["copy-with-property.json", { "copy-with": "true" }],
        ["simple-object.json", { "required-props": "true" }],
        ["identifiers.json", { "use-freezed": "true", "from-map": "true" }],
        [
            "identifiers.json",
            { "use-json-annotation": "true", "from-map": "true" },
        ],
    ],
    sourceFiles: ["src/language/Dart/index.ts"],
};

export const PikeLanguage: Language = {
    name: "pike",
    base: "test/fixtures/pike",
    runCommand(sample: string) {
        return `pike main.pike "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: ["keywords.json", "nbl-stats.json", "bug427.json"],
    allowMissingNull: true,
    // No "discriminated-union", because the values of properties are not decoded.
    features: [
        "strict-optional",
        "enum",
        "integer",
        "minmax",
        "minmaxInteger",
        "minmaxlength",
        "minmaxitems",
        "pattern",
    ],
    output: "TopLevel.pmod",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [
        "optional-property.schema",
        // no implicit cast int <-> float in Pike
        ...skipsIntFloatUnions.filter(
            (schema) =>
                schema !== "integer-float-union.schema" &&
                schema !== "union-int-double.schema" &&
                schema !== "minmax.schema",
        ),
        // all below: not failing on expected failure. That's because Pike's quite tolerant with assignments.
        ...skipsMapValueValidation.filter(
            (schema) => schema !== "go-schema-pattern-properties.schema",
        ),
    ],
    rendererOptions: {},
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/Pike/index.ts"],
};

export const HaskellLanguage: Language = {
    name: "haskell",
    base: "test/fixtures/haskell",
    // --fast disables GHC's optimizations, which dominate the build time of
    // large generated modules.
    setupCommand: "stack build --fast",
    compileCommand: "stack build --fast",
    runCommand(sample: string) {
        return `stack exec haskell -- "${sample}"`;
    },
    diffViaSchema: true,
    roundtripViaSchema: true,
    skipDiffViaSchema: [
        "combinations4.json",
        "keywords.json",
        "bug855-short.json",
        "recursive.json",
        "bug427.json",
    ],
    allowMissingNull: false,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "integer",
        "strict-optional",
    ],
    output: "QuickType.hs",
    topLevel: "QuickType",
    skipJSON: [],
    skipSchema: [],
    rendererOptions: {},
    // The default is array-type=list; this keeps the Vector code path
    // covered.
    quickTestRendererOptions: [{ "array-type": "array" }],
    sourceFiles: ["src/language/Haskell/index.ts"],
};

export const PHPLanguage: Language = {
    name: "php",
    base: "test/fixtures/php",
    runCommand: (sample) => `php main.php "${sample}"`,
    diffViaSchema: false,
    skipDiffViaSchema: [],
    allowMissingNull: true,
    features: [
        "discriminated-union",
        "enum",
        "union",
        "no-defaults",
        "uuid",
        "integer",
        "minmax",
        "minmaxInteger",
        "minmaxitems",
        "date-time",
        "minmaxlength",
        "pattern",
        "strict-optional",
    ],
    output: "TopLevel.php",
    topLevel: "TopLevel",
    skipJSON: [],
    skipSchema: [
        "optional-property.schema",
        // The items of top-level primitive arrays are not validated.
        "issue2680-top-level-array.schema",
    ],
    rendererOptions: {},
    quickTestRendererOptions: [{ "fast-get": "true" }],
    sourceFiles: ["src/language/Php/index.ts"],
};

export const TypeScriptZodLanguage: Language = {
    name: "typescript-zod",
    base: "test/fixtures/typescript-zod",
    setupCommand: "npm install",
    compileCommand: bundleTypeScript,
    runCommand(sample: string) {
        return `node main.cjs "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: [],
    allowMissingNull: false,
    features: [
        "discriminated-union",
        "untagged-union",
        "enum",
        "union",
        "no-defaults",
        "date-time",
        "uuid",
        "bool-string",
        "integer-string",
        "integer",
        "minmax",
        "minmaxInteger",
        "minmaxlength",
        "minmaxitems",
        "pattern",
        "strict-optional",
    ],
    output: "TopLevel.ts",
    topLevel: "TopLevel",
    skipJSON: [
        // Loses properties named `__proto__`.
        "proto-property.json",
    ],
    skipSchema: [],
    rendererOptions: {},
    quickTestRendererOptions: [{ "just-schema": "true" }],
    sourceFiles: ["src/language/TypeScriptZod/index.ts"],
};

export const TypeScriptEffectSchemaLanguage: Language = {
    name: "typescript-effect-schema",
    base: "test/fixtures/typescript-effect-schema",
    setupCommand: "npm install",
    compileCommand: `tsc -p . && ${bundleTypeScript}`,
    runCommand(sample: string) {
        return `node main.cjs "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: [],
    allowMissingNull: false,
    features: [
        "discriminated-union",
        "untagged-union",
        "enum",
        "union",
        "no-defaults",
        "integer",
        "strict-optional",
        "minmaxitems",
        "uuid",
        "minmaxlength",
        "bool-string",
        "date-time",
        "integer-string",
        "pattern",
        "minmax",
        "minmaxInteger",
    ],
    output: "TopLevel.ts",
    topLevel: "TopLevel",
    skipJSON: [
        // Loses properties named `__proto__`.
        "proto-property.json",
    ],
    skipSchema: [],
    rendererOptions: {},
    quickTestRendererOptions: [{ "just-schema": "true" }],
    sourceFiles: ["src/language/TypeScriptEffectSchema/index.ts"],
};

export const TypeScriptEffectSchema3Language: Language = {
    ...TypeScriptEffectSchemaLanguage,
    // The fixture has Effect 3 installed as `effect3`.
    compileCommand: `${bundleTypeScript} --alias:effect=effect3`,
    diffViaSchema: false,
    rendererOptions: { "effect-version": "3" },
    quickTestRendererOptions: [],
};

export const ElixirLanguage: Language = {
    name: "elixir",
    base: "test/fixtures/elixir",
    setupCommand: "mix deps.get",
    compileCommand: "mix compile",
    runCommand(sample: string) {
        return `mix run main.exs "${sample}"`;
    },
    diffViaSchema: true,
    skipDiffViaSchema: [
        "bug863.json",
        "bug427.json",
        "keywords.json",
        "kitchen-sink.json",
        // The class inferred from the `y_object_empty_json` property is named
        // `JSON`, which is reserved; the JSON and JSON Schema pipelines pick
        // different replacement names for it.
        "nst-test-suite.json",
    ],
    allowMissingNull: false,
    features: [
        "discriminated-union",
        "enum",
        "no-defaults",
        "strict-optional",
        "integer",
        "minmax",
        "minmaxInteger",
        "minmaxitems",
        "minmaxlength",
        "pattern",
    ],
    output: "QuickType.ex",
    topLevel: "TopLevel",
    skipJSON: [
        // Some field names are too long to be expressed as atoms and some contain invalid characters.
        "blns-object.json",
        // Doesn't compile (https://github.com/glideapps/quicktype/issues/3608)
        "non-latin-names.json",
        "combining-marks.json",
    ],
    skipSchema: [
        // The test incorrectly succeeds due to the emitter being permissive for unions that contain only primitives. A future enhancement
        // for the Elixir emitter could be a user-controlled 'strict' mode that pattern matches even on unions of only primitive types.
        // A top-level array is deserialized without enforcing its element
        // type, so a mistyped element round-trips instead of failing.
    ],
    rendererOptions: {},
    quickTestRendererOptions: [],
    sourceFiles: ["src/language/Elixir/index.ts"],
};
