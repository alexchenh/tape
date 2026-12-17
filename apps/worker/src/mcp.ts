import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker';
import { describeError, TOOLS, type ToolRequest } from '../../../packages/contracts/src/agent.ts';
import { errorResponse } from './http.ts';
import type { Env } from './platform.ts';
import { admit, type Principal } from './tokens.ts';
import type { Viewer } from './tenancy.ts';

/**
 * The remote MCP server (`/mcp`), built on the official SDK: McpServer for the protocol and its Web Standard streamable HTTP
 * transport, stateless with JSON responses, so a Worker needs no session storage. It is a thin client of the Worker's own API:
 * each tool call becomes one API request made as the caller's owner, through the same route handler, so every tenancy, role, quota
 * and rate rule applies unchanged. The tools come from the shared registry in packages/contracts, the same one the CLI uses.
 */

const INSTRUCTIONS = 'Tape tracks CrowdVolt ticket prices. Call list_events first to get event ids. track_event adds an event from its CrowdVolt URL. It reads prices, manages the events you track, manages your price alerts (an email and a notification to the owner when the best ask or bid reaches a price) and reads your notifications. It cannot write price data.';

export type Dispatch = (request: Request, viewer: Viewer, agentId: string) => Promise<Response>;

function toolResult(status: number, body: unknown) {
  const data = (body ?? {}) as { error?: unknown; outcome?: unknown };
  if (status < 400) return { content: [{ type: 'text' as const, text: JSON.stringify(body) }] };
  const code = String(data.error ?? data.outcome ?? 'request_failed');
  // The code, a plain sentence, and the body when it carries more (such as validation errors).
  return { isError: true, content: [{ type: 'text' as const, text: `${code}: ${describeError(code, status)}${Object.keys(data).length > 1 ? '\n' + JSON.stringify(body) : ''}` }] };
}

function buildServer(origin: string, viewer: Viewer, agentId: string, dispatch: Dispatch) {
  const server = new McpServer({ name: 'tape', version: '0.2.0' }, { instructions: INSTRUCTIONS, jsonSchemaValidator: new CfWorkerJsonSchemaValidator() });
  for (const tool of TOOLS) {
    server.registerTool(tool.name, { description: tool.description, inputSchema: tool.input }, async (args: Record<string, unknown>) => {
      const api: ToolRequest = tool.request(args);
      const init: RequestInit = { method: api.method, headers: { 'content-type': 'application/json' } };
      if (api.body !== undefined) init.body = JSON.stringify(api.body);
      const response = await dispatch(new Request(new URL(api.path, origin), init), viewer, agentId);
      return toolResult(response.status, await response.json().catch(() => null));
    });
  }
  return server;
}

/** Serves one MCP request for a caller the OAuth provider (or the API-token check) has already authenticated. */
export async function handleMcp(request: Request, env: Env, principal: Principal, dispatch: Dispatch): Promise<Response> {
  const url = new URL(request.url);
  // A browser page must not be able to drive this endpoint (DNS rebinding); real MCP clients send no Origin.
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return errorResponse(403, 'invalid_origin');
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
  if (Number(request.headers.get('content-length') || 0) > 300 * 1024) return errorResponse(413, 'payload_too_large');
  const admitted = await admit(principal, request, env);
  if (!admitted.ok) {
    return Response.json({ error: admitted.code, message: describeError(admitted.code, admitted.status) }, { status: admitted.status, headers: admitted.status === 401 ? { 'www-authenticate': 'Bearer error="invalid_token"' } : {} });
  }
  const server = buildServer(url.origin, admitted.viewer, principal.agentId, dispatch);
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}
