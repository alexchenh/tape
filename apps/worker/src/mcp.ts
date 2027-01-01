import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker';
import { ADMIN_TOOLS, describeError, PUBLIC_TOOLS, type ToolRequest } from '../../../packages/contracts/src/agent.ts';
import { errorResponse, parseBody } from './http.ts';
import { PRIVATE_ADMIN_TOOLS, PRIVATE_INSTRUCTIONS, PRIVATE_TOOLS } from '../../../packages/contracts/src/private-agent.ts';
import { privateToolsEnabled } from './private-routes.ts';
import { SERVER_ICONS } from './mcp-icon.ts';
import type { Env } from './platform.ts';
import { admit, type Principal } from './tokens.ts';
import type { Viewer } from './tenancy.ts';

/**
 * The remote MCP server (`/mcp`), built on the official SDK: McpServer for the protocol and its Web Standard streamable HTTP
 * transport, stateless with JSON responses, so a Worker needs no session storage. It is a thin client of the Worker's own API:
 * each tool call becomes one API request made as the caller's owner, through the same route handler, so every tenancy, role, quota
 * and rate rule applies unchanged. The tools come from the shared registry in packages/contracts, the same one the CLI uses.
 */

const INSTRUCTIONS = 'Tape tracks CrowdVolt ticket prices. To browse every event Tape has, call list_events with scope "all"; to follow one of them, call join_event with its id. To add an event Tape does not have yet, find it by name, artist or venue with search_events, then call track_event with its url. Read prices with get_order_book (latest order book) and get_history (past snapshots), and call create_alert to get an email and a notification when the best ask or bid reaches a price. Tape also manages the events you track and your notifications. It cannot write price data. Tools are added often, so list them again when one seems to be missing rather than relying on a saved list.';

const MAX_BODY = 300 * 1024;

export type Dispatch = (request: Request, viewer: Viewer, agentId: string) => Promise<Response>;

function toolResult(status: number, body: unknown) {
  const data = (body ?? {}) as { error?: unknown; outcome?: unknown };
  if (status < 400) return { content: [{ type: 'text' as const, text: JSON.stringify(body) }] };
  const code = String(data.error ?? data.outcome ?? 'request_failed');
  // The code, a plain sentence, and the body when it carries more (such as validation errors).
  return { isError: true, content: [{ type: 'text' as const, text: `${code}: ${describeError(code, status)}${Object.keys(data).length > 1 ? '\n' + JSON.stringify(body) : ''}` }] };
}

function buildServer(origin: string, viewer: Viewer, agentId: string, dispatch: Dispatch, withPrivate: boolean) {
  const server = new McpServer({ name: 'tape', title: 'Tape', version: '0.2.0', websiteUrl: origin, icons: SERVER_ICONS }, { instructions: withPrivate ? INSTRUCTIONS + PRIVATE_INSTRUCTIONS : INSTRUCTIONS, jsonSchemaValidator: new CfWorkerJsonSchemaValidator() });
  const tools = [...PUBLIC_TOOLS, ...(viewer.role === 'admin' ? [...ADMIN_TOOLS, ...PRIVATE_ADMIN_TOOLS] : []), ...(withPrivate ? PRIVATE_TOOLS : [])];
  for (const tool of tools) {
    server.registerTool(tool.name, { title: tool.title, description: tool.description, inputSchema: tool.input, annotations: tool.annotations }, async (args: Record<string, unknown>) => {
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
  const admitted = await admit(principal, request, env);
  if (!admitted.ok) {
    return Response.json({ error: admitted.code, message: describeError(admitted.code, admitted.status) }, { status: admitted.status, headers: admitted.status === 401 ? { 'www-authenticate': 'Bearer error="invalid_token"' } : {} });
  }
  let message: unknown;
  // Measured as read: a streamed request names no length.
  try { message = await parseBody(request, MAX_BODY); } catch (error) {
    return (error as Error).message === 'payload_too_large' ? errorResponse(413, 'payload_too_large') : errorResponse(400, 'invalid_json');
  }
  // A request spends one unit of the token's budget, so it carries one message.
  if (Array.isArray(message)) return errorResponse(400, 'batch_not_supported');
  const server = buildServer(url.origin, admitted.viewer, principal.agentId, dispatch, await privateToolsEnabled(env, admitted.viewer));
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request, { parsedBody: message });
}
