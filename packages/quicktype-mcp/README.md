# quicktype-mcp

The [Model Context Protocol](https://modelcontextprotocol.io) server at
[mcp.quicktype.io](https://mcp.quicktype.io). It gives agents a `quicktype` tool
that infers types from JSON and generates code for them.

It uses `quicktype-core` from this repository, not the published npm package,
so build the core first and again after changing it.

From the repository root, with Node 22.22 or later:

```bash
npm ci
npm run build:mcp                      # core + type check
npm start --workspace quicktype-mcp    # http://localhost:3000, MCP endpoint at /mcp
```

To connect an MCP client, use `https://mcp.quicktype.io/mcp`.

## The `quicktype` tool

- `json` (required): the JSON to infer types from. JSON5 and JSON Lines work, too.
- `language`: the target language. Defaults to `schema` (JSON Schema). The
  supported languages are listed in `src/index.ts`.
- `typeName`: the name of the top-level type. Defaults to `GeneratedType`.
- `justTypes`: whether to leave out parsing and serialization code. Defaults to
  `false`.

## Deployment

Vercel builds this directory using `vercel.json`: `src/index.ts` becomes the
function, and `public/` is served as static files. Merging to `master` deploys
to production, including any unreleased `quicktype-core` changes. Pull requests
get a preview deployment; those from forks need a Vercel team member to
authorize them.

## Analytics

`src/analytics.ts` reports usage to PostHog, including the client's IP address
and user agent, the language, the type name, and sizes. It never sends the JSON
or the generated code. The project key in that file is a public client
identifier, not a secret. Events go through `https://ingest.honeydog.app` by
default. Set `POSTHOG_PROJECT_API_KEY` and `POSTHOG_HOST` at runtime to override
the project and intake host, for example to keep local runs out of production data.
