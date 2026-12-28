import { Hono } from "hono";
import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import {
  quicktype,
  InputData,
  jsonInputForTargetLanguage,
} from "quicktype-core";
import { readFileSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";
import {
  flushAnalytics,
  trackMcpEvent,
  trackPageview,
  trackQuicktypeUsage,
  withRequestContext,
} from "./analytics.js";

const app = new Hono();

app.use("*", async (c, next) => {
  await withRequestContext(c.req.raw, async () => {
    try {
      await next();
    } finally {
      await flushAnalytics();
    }
  });
});

// Supported target languages for quicktype
const targetLanguages = [
  "ruby",
  "javascript",
  "flow",
  "rust",
  "kotlin",
  "dart",
  "python",
  "csharp",
  "go",
  "cpp",
  "java",
  "scala3",
  "typescript",
  "swift",
  "objc",
  "elm",
  "schema",
  "pike",
  "javascript-prop-types",
  "haskell",
  "php",
  "lean",
] as const;

// Create MCP handler
const handler = createMcpHandler(
  (server) => {
    const toolSchema = z.object({
      json: z
        .string()
        .describe(
          "The JSON data to infer types from. Can be a single JSON object or array, or JSON Lines. Comments, trailing commas, and unquoted keys are fine."
        ),
      language: z
        .enum(targetLanguages)
        .default("schema")
        .describe("Language for code generation. Defaults to JSON Schema."),
      typeName: z
        .string()
        .default("GeneratedType")
        .describe("Name for the generated top-level type"),
      justTypes: z
        .boolean()
        .default(false)
        .optional()
        .describe(
          "If true, output only type definitions without parsing/serialization code. Supported by many quicktype languages."
        ),
    });

    server.registerTool(
      "quicktype",
      {
        description:
          "Understand the shape and purpose of JSON data by inferring its high-level structure. This tool analyzes JSON samples and generates type definitions and serialization code for various programming languages. Use this tool to reason about JSON data structure—you don't need to use the generated code, but it can help you understand how the data is organized, what fields are required vs optional, what types are used, and how the data producer intended it to be structured.",
        inputSchema: toolSchema,
      },
      async ({ json, language, typeName, justTypes }) => {
        const started = Date.now();
        const justTypesValue = justTypes ?? false;
        try {
          const jsonInput = jsonInputForTargetLanguage(language);
          await jsonInput.addSource({
            name: typeName,
            samples: [json],
          });

          const inputData = new InputData();
          inputData.addInput(jsonInput);

          const result = await quicktype({
            inputData,
            lang: language,
            rendererOptions: {
              justTypes: justTypesValue,
            },
          });

          const generatedCode = result.lines.join("\n");
          trackQuicktypeUsage({
            json,
            language,
            typeName,
            justTypes: justTypesValue,
            generatedCode,
            success: true,
            durationMs: Date.now() - started,
          });

          return {
            content: [
              {
                type: "text",
                text: generatedCode,
              },
            ],
          };
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : "Unknown error occurred";
          trackQuicktypeUsage({
            json,
            language,
            typeName,
            justTypes: justTypesValue,
            success: false,
            error: errorMessage,
            durationMs: Date.now() - started,
          });
          return {
            content: [
              {
                type: "text",
                text: `Error generating types: ${errorMessage}`,
              },
            ],
            isError: true,
          };
        }
      }
    );
  },
  {
    verboseLogs: true,
    onEvent: trackMcpEvent,
  }
);

// Mount MCP handler on /mcp route (it handles transport internally)
app.all("/mcp", async (c) => {
  return await handler(c.req.raw);
});
app.all("/mcp/*", async (c) => {
  return await handler(c.req.raw);
});

// Index route with instructions - serve static HTML file
app.get("/", async (c) => {
  trackPageview(c.req.url);
  try {
    const __dirname = fileURLToPath(new URL(".", import.meta.url));
    const publicPath = join(__dirname, "..", "public", "index.html");
    const html = readFileSync(publicPath, "utf-8");
    return c.html(html);
  } catch (error) {
    // Fallback if file can't be read
    return c.html(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>quicktype MCP Server</title>
</head>
<body>
  <h1>quicktype MCP Server</h1>
  <p>To use this MCP server, add the following URL to your MCP client configuration:</p>
  <p><code>https://mcp.quicktype.io/mcp</code></p>
  <p>This server provides a <code>quicktype</code> tool that generates strongly-typed models and serializers from JSON data for various programming languages.</p>
</body>
</html>`);
  }
});

export default app;

// Start server when run directly (for local development)
// Check if this file is being run directly (not imported)
const isMainModule =
  import.meta.url === `file://${process.argv[1]}` ||
  import.meta.url.endsWith(process.argv[1]?.replace(/\\/g, "/") || "") ||
  process.argv[1]?.includes("index.ts");

if (isMainModule) {
  const { serve } = await import("@hono/node-server");
  serve(app, (info) => {
    console.log(`Server is running at http://localhost:${info.port}`);
  });
}
