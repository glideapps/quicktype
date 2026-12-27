import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { PostHog } from "posthog-node";

/** Same project API key as app.quicktype.io (`posthog.init('phc_...')`). */
export const POSTHOG_PROJECT_API_KEY =
  process.env.POSTHOG_PROJECT_API_KEY ??
  "phc_CvPo3CPYCQLrQvd5rXPzwZD7bpsntKgwFgki4dB2Xc3D";

export const POSTHOG_HOST =
  process.env.POSTHOG_HOST?.trim() || "https://ingest.honeydog.app";

type RequestStore = {
  request: Request;
  /** JSON-RPC body of the MCP request being served. */
  mcpParameters?: unknown;
};

type McpEvent = {
  type:
    | "SESSION_STARTED"
    | "SESSION_ENDED"
    | "REQUEST_RECEIVED"
    | "REQUEST_COMPLETED"
    | "ERROR";
  timestamp?: number;
  sessionId?: string;
  requestId?: string;
  transport?: "SSE" | "HTTP";
  clientInfo?: {
    userAgent?: string;
    ip?: string;
  };
  method?: string;
  parameters?: unknown;
  result?: unknown;
  duration?: number;
  status?: "success" | "error";
  error?: Error | string;
  context?: string;
  source?: "request" | "session" | "system";
  severity?: "warning" | "error" | "fatal";
};

const requestContext = new AsyncLocalStorage<RequestStore>();

let client: PostHog | undefined;

function getClient(): PostHog {
  if (!client) {
    client = new PostHog(POSTHOG_PROJECT_API_KEY, {
      host: POSTHOG_HOST,
      flushAt: 1,
      flushInterval: 0,
      disableGeoip: false,
    });
  }
  return client;
}

export function withRequestContext<T>(request: Request, fn: () => T): T {
  return requestContext.run({ request }, fn);
}

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function header(request: Request | undefined, name: string): string | undefined {
  return request?.headers.get(name) ?? undefined;
}

function clientIp(request: Request | undefined): string | undefined {
  const forwarded = header(request, "x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim();
  }
  return header(request, "x-real-ip") ?? undefined;
}

function distinctId(sessionId?: string): string {
  if (sessionId) {
    return `mcp:${sessionId}`;
  }

  const request = requestContext.getStore()?.request;
  const mcpSession = header(request, "mcp-session-id");
  if (mcpSession) {
    return `mcp:${mcpSession}`;
  }

  const ip = clientIp(request);
  const userAgent = header(request, "user-agent") ?? "";
  if (ip || userAgent) {
    const hash = createHash("sha256")
      .update(`${ip ?? ""}|${userAgent}`)
      .digest("hex")
      .slice(0, 32);
    return `mcp:${hash}`;
  }

  return "mcp:anonymous";
}

function baseProperties(
  extras: Record<string, unknown> = {}
): Record<string, unknown> {
  const request = requestContext.getStore()?.request;
  return {
    $process_person_profile: false,
    source: "mcp",
    $useragent: header(request, "user-agent"),
    $ip: clientIp(request),
    mcp_session_id: header(request, "mcp-session-id"),
    ...extras,
  };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function sanitizeToolArguments(
  args: Record<string, unknown> | undefined
): Record<string, unknown> {
  const json = stringValue(args?.json);
  return {
    language: args?.language,
    type_name: args?.typeName,
    just_types: args?.justTypes,
    json_size_bytes: json ? utf8Bytes(json) : undefined,
  };
}

/** Never forward raw JSON samples or generated code to PostHog. */
export function sanitizeMcpPayload(
  method: string | undefined,
  payload: unknown
): Record<string, unknown> | undefined {
  const body = asRecord(payload);
  if (!body) {
    return undefined;
  }

  const rpcMethod = stringValue(body.method) ?? method;
  const params = asRecord(body.params) ?? body;

  if (rpcMethod === "initialize") {
    const clientInfo = asRecord(params.clientInfo);
    return {
      protocol_version: params.protocolVersion,
      client_name: clientInfo?.name,
      client_version: clientInfo?.version,
    };
  }

  if (rpcMethod === "tools/call") {
    return {
      tool: params.name ?? "quicktype",
      ...sanitizeToolArguments(asRecord(params.arguments)),
    };
  }

  if (rpcMethod === "tools/list") {
    return { tool_list: true };
  }

  return rpcMethod ? { method: rpcMethod } : undefined;
}

function capture(event: string, properties: Record<string, unknown>, sessionId?: string) {
  try {
    getClient().capture({
      distinctId: distinctId(sessionId),
      event,
      properties: baseProperties(properties),
    });
  } catch (error) {
    console.error("PostHog capture failed", error);
  }
}

export function trackMcpEvent(event: McpEvent): void {
  switch (event.type) {
    case "SESSION_STARTED":
      capture(
        "mcp.session_started",
        {
          transport: event.transport,
          client_user_agent: event.clientInfo?.userAgent,
          client_ip: event.clientInfo?.ip,
        },
        event.sessionId
      );
      return;
    case "SESSION_ENDED":
      capture(
        "mcp.session_ended",
        { transport: event.transport },
        event.sessionId
      );
      return;
    case "REQUEST_RECEIVED": {
      // mcp-handler only includes the parameters here, not on completion.
      const store = requestContext.getStore();
      if (store) {
        store.mcpParameters = event.parameters;
      }
      return;
    }
    case "REQUEST_COMPLETED":
      capture(
        "mcp.request",
        {
          method: event.method,
          status: event.status,
          duration_ms: event.duration,
          ...sanitizeMcpPayload(
            event.method,
            requestContext.getStore()?.mcpParameters
          ),
        },
        event.sessionId
      );
      return;
    case "ERROR":
      capture(
        "mcp.error",
        {
          error:
            event.error instanceof Error ? event.error.message : String(event.error ?? ""),
          context: event.context,
          source: event.source,
          severity: event.severity,
        },
        event.sessionId
      );
      return;
    default:
      return;
  }
}

export type QuicktypeUsage = {
  language: string;
  typeName: string;
  justTypes: boolean;
  json: string;
  generatedCode?: string;
  success: boolean;
  error?: string;
  durationMs: number;
};

export function trackQuicktypeUsage(usage: QuicktypeUsage): void {
  const generatedCode = usage.generatedCode ?? "";
  capture("mcp.quicktype", {
    language: usage.language,
    type_name: usage.typeName,
    just_types: usage.justTypes,
    json_size_bytes: utf8Bytes(usage.json),
    generated_code_size_bytes: generatedCode ? utf8Bytes(generatedCode) : 0,
    generated_lines: generatedCode ? generatedCode.split("\n").length : 0,
    success: usage.success,
    error: usage.error,
    duration_ms: usage.durationMs,
    enabled_language_flags: usage.justTypes ? ["justTypes"] : [],
  });
}

export function trackPageview(url: string): void {
  const request = requestContext.getStore()?.request;
  capture("$pageview", {
    $current_url: url,
    $host: request ? new URL(request.url).host : undefined,
  });
}

export async function flushAnalytics(): Promise<void> {
  if (!client) {
    return;
  }
  try {
    await client.flush();
  } catch (error) {
    console.error("PostHog flush failed", error);
  }
}
