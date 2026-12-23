/**
 * Streamable HTTP MCP 双端点服务
 * /mcp           -> 135 个全部工具（要求读写密钥，guest 拒绝写入）
 * /mcp/readonly  -> 43 个只读工具（支持只读或读写密钥）
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { OFFICIAL_INSTRUCTIONS, READONLY_TOOL_NAMES } from '@lineargo/contracts';
import { resolveAuthFromBearer } from '../services/authService.js';
import type { AuthContext } from '../services/context.js';
import { getRegisteredTools, TOOL_HANDLERS } from './registry.js';

function createMcpServerForRequest(ctx: AuthContext, readonlyOnly: boolean): Server {
  const effectiveReadonly = readonlyOnly || ctx.scope === 'ro' || ctx.role === 'guest';
  const server = new Server(
    {
      name: effectiveReadonly ? 'lineargo-mcp-readonly' : 'lineargo-mcp',
      version: '1.0.3',
    },
    {
      capabilities: { tools: {} },
      instructions: `LinearGo 局域网自托管 MCP 服务（100% 兼容 Linear 现有 135 个工具名与参数结构）。\n\n${OFFICIAL_INSTRUCTIONS}`,
    }
  );

  // 返回原版提取的工具契约（43 只读 / 135 全部）
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = getRegisteredTools(readonlyOnly);
    return {
      tools: tools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema as { type: 'object'; properties?: Record<string, unknown>; required?: string[] },
      })),
    };
  });

  // 工具执行入口
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name, arguments: args = {} } = req.params;
    const handler = TOOL_HANDLERS[name];
    if (!handler) {
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ error: `未找到工具: ${name}` }) }],
      };
    }
    if (readonlyOnly && !READONLY_TOOL_NAMES.has(name)) {
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ error: `只读端点 /mcp/readonly 禁止调用写入工具: ${name}` }) }],
      };
    }
    if (effectiveReadonly && !READONLY_TOOL_NAMES.has(name)) {
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ error: `当前密钥或账号仅限只读，禁止调用写入工具: ${name}` }) }],
      };
    }

    try {
      const result = await handler(ctx, args as Record<string, unknown>);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
      };
    }
  });

  return server;
}

export async function handleMcpHttpRequest(
  request: FastifyRequest,
  reply: FastifyReply,
  readonlyOnly: boolean
) {
  const ctx = await resolveAuthFromBearer(request.headers.authorization);
  if (!ctx) {
    return reply.status(401).send({
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message: '未授权：请在请求头携带有效的 Authorization: Bearer <个人密钥>',
      },
      id: null,
    });
  }

  // 在无状态模式下，为单次请求构建轻量的 Server + Transport（兼容所有 HTTP MCP 客户端）
  const server = createMcpServerForRequest(ctx, readonlyOnly);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  reply.hijack();
  reply.raw.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  await server.connect(transport);
  await transport.handleRequest(request.raw, reply.raw, request.body);
}
