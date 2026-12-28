const fs = require("node:fs");

const { Ajv2020 } = require("ajv/dist/2020");
const addFormats = require("ajv-formats");

// OpenAPI 3.0 has no `null` type, which JSON Schema needs.
function convertNullable(value) {
    if (Array.isArray(value)) return value.map(convertNullable);
    if (typeof value !== "object" || value === null) return value;

    const result = Object.create(null);
    for (const [key, v] of Object.entries(value)) {
        result[key] = convertNullable(v);
    }

    // A property can have this name, too.
    if (result.nullable !== true) return result;

    delete result.nullable;
    return { anyOf: [result, { type: "null" }] };
}

async function main() {
    const { Validator } = await import("@seriousme/openapi-schema-validator");

    const input = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));

    // Checks the document with the official schema for its version.
    const validator = new Validator();
    const result = await validator.validate(
        fs.readFileSync("TopLevel.yaml", "utf8"),
    );
    // Other errors are about references, which Ajv checks below. The validator
    // mistakes properties with the name `$ref` for them.
    if (!result.valid && Array.isArray(result.errors)) {
        throw new Error(`Invalid document: ${JSON.stringify(result.errors)}`);
    }

    const { openapi, components } = validator.specification;
    const ajv = new Ajv2020({ ownProperties: true, allowUnionTypes: true });
    addFormats(ajv);
    ajv.addKeyword("discriminator");
    // Ajv is stricter than quicktype about what a URI is.
    ajv.addFormat("uri", true);
    ajv.addFormat("integer", true);
    ajv.addFormat("boolean", true);
    ajv.addKeyword("components");
    const schemas = openapi.startsWith("3.0")
        ? convertNullable(components.schemas)
        : components.schemas;
    const validate = ajv.compile({
        $ref: "#/components/schemas/TopLevel",
        components: { schemas },
    });
    if (!validate(input)) {
        throw new Error(ajv.errorsText(validate.errors));
    }

    console.log(JSON.stringify(input));
}

main().catch((e) => {
    console.error(e.message);
    process.exit(1);
});
