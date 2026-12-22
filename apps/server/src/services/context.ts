/**
 * 请求上下文、极简权限校验、审计日志写入与轻量 SSE 事件广播器
 */
import { EventEmitter } from 'node:events';
import { db } from '../db/index.js';
import { activityLogs, inboxNotifications, workspaces } from '../db/schema.js';
import { asc } from 'drizzle-orm';

export interface AuthContext {
  userId: string;
  workspaceId: string;
  email: string;
  name: string;
  role: 'admin' | 'member' | 'guest';
  scope: 'rw' | 'ro';
  channel: 'web' | 'mcp' | 'migration';
}

export const eventBus = new EventEmitter();
eventBus.setMaxListeners(100);

export function emitEntityChanged(entityType: string, entityId: string, action: string) {
  eventBus.emit('change', {
    entityType,
    entityId,
    action,
    at: new Date().toISOString(),
  });
}

// 获取当前默认工作区 ID（局域网单工作区部署）
export async function getDefaultWorkspaceId(): Promise<string> {
  const [ws] = await db.select().from(workspaces).orderBy(asc(workspaces.createdAt)).limit(1);
  if (!ws) {
    throw new HttpError(503, '工作区尚未初始化，请先访问首页完成初始化设置');
  }
  return ws.id;
}

export class HttpError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function requireWrite(ctx: AuthContext) {
  if (ctx.scope === 'ro') {
    throw new HttpError(403, '当前为只读访问密钥，禁止执行写入操作');
  }
  if (ctx.role === 'guest') {
    throw new HttpError(403, '访客账号仅具备只读权限');
  }
}

export function requireAdmin(ctx: AuthContext) {
  if (ctx.role !== 'admin') {
    throw new HttpError(403, '此操作仅限工作区管理员执行');
  }
}

export async function recordActivity(
  tx: Pick<typeof db, 'insert'>,
  input: {
    entityType: string;
    entityId: string;
    actorId?: string | null;
    action: string;
    channel: 'web' | 'mcp' | 'migration';
    changes?: Record<string, unknown>;
  }
) {
  await tx.insert(activityLogs).values({
    entityType: input.entityType,
    entityId: input.entityId,
    actorId: input.actorId || null,
    action: input.action,
    channel: input.channel,
    changes: input.changes || {},
  });
  emitEntityChanged(input.entityType, input.entityId, input.action);
}

export async function pushNotification(
  tx: Pick<typeof db, 'insert'>,
  input: {
    userId?: string | null;
    actorId?: string | null;
    entityType: string;
    entityId: string;
    type: string;
    summary: string;
  }
) {
  if (!input.userId || input.userId === input.actorId) return;
  await tx.insert(inboxNotifications).values({
    userId: input.userId,
    entityType: input.entityType,
    entityId: input.entityId,
    type: input.type,
    summary: input.summary,
  });
}

// 计算当前读取时刻的有效“延后/提醒”标记（替代常驻 60 秒定时器）
export function isSnoozedActive(snoozedUntilAt: Date | null | undefined): boolean {
  if (!snoozedUntilAt) return false;
  return new Date(snoozedUntilAt).getTime() > Date.now();
}

export function isReminderDue(remindAt: Date | null | undefined, dismissedAt: Date | null | undefined): boolean {
  if (dismissedAt || !remindAt) return false;
  return new Date(remindAt).getTime() <= Date.now();
}
