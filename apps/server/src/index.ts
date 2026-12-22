/**
 * LinearGo 服务端启动入口（Fastify 5）
 * 同时托管：Web REST API + /mcp（135 工具） + /mcp/readonly（43 工具） + 前端静态产物
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { runMigrations } from './db/migrate.js';
import { registerApiRoutes } from './routes/api.js';
import { handleMcpHttpRequest } from './mcp/server.js';
import { HttpError } from './services/context.js';
import { getToolCoverageReport } from './mcp/registry.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function buildApp() {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL || 'info' },
    bodyLimit: 105 * 1024 * 1024, // 允许 100 MB 上传包或 JSON 迁移包
  });

  // 支持裸二进制上传请求体（用于 /api/files/upload/:token）
  app.addContentTypeParser(/^image\/|^application\/octet-stream|^application\/pdf|^video\/|^audio\//, { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });

  await app.register(cors, {
    origin: true,
    credentials: true,
  });
  await app.register(cookie, {
    secret: process.env.COOKIE_SECRET || 'lineargo-lan-dev-cookie-secret',
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) {
      return reply.status(err.statusCode).send({ error: err.message });
    }
    app.log.error(err);
    const status = (err as { statusCode?: number }).statusCode || 500;
    const message = err instanceof Error ? err.message : '服务器内部错误';
    return reply.status(status).send({ error: message });
  });

  // 挂载双 Streamable HTTP MCP 端点
  app.all('/mcp', async (req, reply) => handleMcpHttpRequest(req, reply, false));
  app.all('/mcp/readonly', async (req, reply) => handleMcpHttpRequest(req, reply, true));

  // 挂载 REST API
  await registerApiRoutes(app);

  // 托管构建后的前端静态页面（SPA 回退）
  const webDistCandidates = [
    path.resolve(__dirname, '../../web/dist'),
    path.resolve(process.cwd(), 'apps/web/dist'),
  ];
  const webDist = webDistCandidates.find((d) => fs.existsSync(d));
  if (webDist) {
    await app.register(fastifyStatic, { root: webDist, prefix: '/' });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/mcp')) {
        return reply.status(404).send({ error: `接口不存在: ${req.url}` });
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}

async function start() {
  await runMigrations();
  const cov = getToolCoverageReport();
  console.log(
    `工具注册表自检: 契约 ${cov.totalCatalog} | 已绑定 ${cov.totalHandlers} | 只读 ${cov.readonlyCount} | 缺失 ${cov.missing.length}`
  );
  const app = await buildApp();
  const port = Number(process.env.PORT || 3840);
  const host = process.env.HOST || '0.0.0.0';
  await app.listen({ port, host });
  console.log(`LinearGo 已启动: http://${host}:${port} (MCP: /mcp & /mcp/readonly)`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  start().catch((err) => {
    console.error('LinearGo 启动失败:', err);
    process.exit(1);
  });
}
