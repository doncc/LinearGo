/**
 * 认证、工作区初始化、会话与个人 MCP 密钥服务
 * 局域网极简原则：邮箱密码哈希 + Web 会话 + Bearer 个人密钥（读写/只读）。
 */
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { db } from '../db/index.js';
import {
  workspaces,
  users,
  sessions,
  apiTokens,
  teams,
  workflowStates,
  teamMembers,
  riskAssessmentConfigs,
} from '../db/schema.js';
import {
  decryptApiToken,
  encryptApiToken,
  generateApiToken,
  generateSessionToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from '../lib/crypto.js';
import { HttpError, type AuthContext } from './context.js';

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 天

const DEFAULT_STATES = [
  { name: '待分诊', type: 'triage', color: '#f59e0b', position: 0, isDefault: false },
  { name: '待规划', type: 'backlog', color: '#94a3b8', position: 1, isDefault: false },
  { name: '未开始', type: 'unstarted', color: '#64748b', position: 2, isDefault: true },
  { name: '进行中', type: 'started', color: '#3b82f6', position: 3, isDefault: false },
  { name: '已完成', type: 'completed', color: '#10b981', position: 4, isDefault: false },
  { name: '已取消', type: 'canceled', color: '#ef4444', position: 5, isDefault: false },
];

export async function getWorkspaceStatus() {
  const [ws] = await db.select().from(workspaces).limit(1);
  if (!ws || !ws.initialized) {
    return { initialized: false, workspace: null };
  }
  return {
    initialized: true,
    workspace: {
      id: ws.id,
      name: ws.name,
      slug: ws.slug,
      timezone: ws.timezone,
    },
  };
}

export async function initializeWorkspace(input: {
  workspaceName: string;
  adminName: string;
  adminEmail: string;
  adminPassword: string;
  defaultTeamName?: string;
  defaultTeamKey?: string;
}) {
  const existing = await db.select().from(workspaces).limit(1);
  if (existing.length > 0 && existing[0].initialized) {
    throw new HttpError(409, '工作区已完成初始化，请直接登录');
  }
  const email = input.adminEmail.trim().toLowerCase();
  if (!email || !input.adminPassword || input.adminPassword.length < 6) {
    throw new HttpError(400, '请提供有效邮箱与至少 6 位密码');
  }

  return db.transaction(async (tx) => {
    const slug =
      input.workspaceName
        .toLowerCase()
        .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
        .replace(/^-|-$/g, '') || 'lineargo';
    const [ws] = await tx
      .insert(workspaces)
      .values({
        name: input.workspaceName.trim() || 'LinearGo',
        slug,
        initialized: true,
      })
      .returning();

    const [admin] = await tx
      .insert(users)
      .values({
        workspaceId: ws.id,
        email,
        name: input.adminName.trim() || '管理员',
        displayName: input.adminName.trim() || '管理员',
        passwordHash: hashPassword(input.adminPassword),
        role: 'admin',
        active: true,
      })
      .returning();

    // 初始化默认风险评估配置
    await tx.insert(riskAssessmentConfigs).values({
      workspaceId: ws.id,
      enabled: false,
      instructions: '检查改动范围、破坏性数据库变更、权限与安全边界。',
    });

    // 创建一个默认团队与 6 个标准工作流状态，开箱即用
    const teamKey = (input.defaultTeamKey || 'GEN').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7) || 'GEN';
    const [team] = await tx
      .insert(teams)
      .values({
        workspaceId: ws.id,
        name: input.defaultTeamName?.trim() || '默认团队',
        key: teamKey,
        description: 'LinearGo 初始化默认团队',
      })
      .returning();

    await tx.insert(teamMembers).values({
      teamId: team.id,
      userId: admin.id,
      role: 'owner',
    });

    await tx.insert(workflowStates).values(
      DEFAULT_STATES.map((s) => ({
        teamId: team.id,
        name: s.name,
        type: s.type,
        color: s.color,
        position: s.position,
        isDefault: s.isDefault,
      }))
    );

    // 签发登录会话
    const rawSession = generateSessionToken();
    await tx.insert(sessions).values({
      userId: admin.id,
      tokenHash: hashToken(rawSession),
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    });

    // 顺带签发一把初始读写 MCP 密钥（同时加密留存副本，供本人后续再次复制）
    const token = generateApiToken('rw');
    await tx.insert(apiTokens).values({
      userId: admin.id,
      name: '默认读写密钥',
      tokenPrefix: token.prefix,
      tokenSuffix: token.suffix,
      tokenCiphertext: encryptApiToken(token.plaintext),
      tokenHash: token.hash,
      scope: 'rw',
    });

    return {
      workspace: ws,
      user: sanitizeUser(admin),
      team,
      sessionToken: rawSession,
      initialApiToken: token.plaintext,
    };
  });
}

export function sanitizeUser(u: typeof users.$inferSelect) {
  return {
    id: u.id,
    workspaceId: u.workspaceId,
    email: u.email,
    name: u.name,
    displayName: u.displayName || u.name,
    role: u.role as 'admin' | 'member' | 'guest',
    avatarUrl: u.avatarUrl,
    active: u.active,
    isBot: u.isBot,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

export async function loginWithPassword(email: string, password: string, userAgent?: string) {
  const normalized = email.trim().toLowerCase();
  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.email, normalized), isNull(users.deletedAt)))
    .limit(1);
  if (!user || !user.active || !verifyPassword(password, user.passwordHash)) {
    throw new HttpError(401, '邮箱或密码错误');
  }
  const rawSession = generateSessionToken();
  await db.insert(sessions).values({
    userId: user.id,
    tokenHash: hashToken(rawSession),
    userAgent: userAgent || null,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });
  return { user: sanitizeUser(user), sessionToken: rawSession };
}

export async function logoutSession(rawSession: string) {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(rawSession)));
}

export async function resolveAuthFromSession(rawSession: string | undefined): Promise<AuthContext | null> {
  if (!rawSession) return null;
  const rows = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, hashToken(rawSession)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (rows.length === 0 || !rows[0].user.active) return null;
  const u = rows[0].user;
  return {
    userId: u.id,
    workspaceId: u.workspaceId,
    email: u.email,
    name: u.name,
    role: u.role as 'admin' | 'member' | 'guest',
    scope: u.role === 'guest' ? 'ro' : 'rw',
    channel: 'web',
  };
}

export async function resolveAuthFromBearer(authHeader: string | undefined): Promise<AuthContext | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const raw = authHeader.slice(7).trim();
  if (!raw) return null;
  const rows = await db
    .select({ token: apiTokens, user: users })
    .from(apiTokens)
    .innerJoin(users, eq(apiTokens.userId, users.id))
    .where(and(eq(apiTokens.tokenHash, hashToken(raw)), isNull(apiTokens.revokedAt)))
    .limit(1);
  if (rows.length === 0) return null;
  const { token, user } = rows[0];
  if (!user.active) return null;
  if (token.expiresAt && new Date(token.expiresAt).getTime() <= Date.now()) return null;

  // 异步刷新最后使用时间（失败不阻塞调用）
  db.update(apiTokens)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiTokens.id, token.id))
    .catch(() => {});

  return {
    userId: user.id,
    workspaceId: user.workspaceId,
    email: user.email,
    name: user.name,
    role: user.role as 'admin' | 'member' | 'guest',
    scope: user.role === 'guest' ? 'ro' : (token.scope as 'rw' | 'ro'),
    channel: 'mcp',
  };
}

export async function createUserApiToken(
  ctx: AuthContext,
  input: { name: string; scope?: 'rw' | 'ro'; expiresInDays?: number | null }
) {
  const scope: 'rw' | 'ro' = ctx.role === 'guest' ? 'ro' : input.scope === 'ro' ? 'ro' : 'rw';
  const gen = generateApiToken(scope);
  const expiresAt =
    input.expiresInDays && input.expiresInDays > 0
      ? new Date(Date.now() + input.expiresInDays * 86400 * 1000)
      : null;
  const [row] = await db
    .insert(apiTokens)
    .values({
      userId: ctx.userId,
      name: input.name.trim() || (scope === 'ro' ? '只读密钥' : '读写密钥'),
      tokenPrefix: gen.prefix,
      tokenSuffix: gen.suffix,
      tokenCiphertext: encryptApiToken(gen.plaintext),
      tokenHash: gen.hash,
      scope,
      expiresAt,
    })
    .returning();
  return {
    id: row.id,
    name: row.name,
    prefix: row.tokenPrefix,
    suffix: row.tokenSuffix,
    canCopy: true,
    scope: row.scope,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    plaintext: gen.plaintext,
  };
}

export async function listUserApiTokens(ctx: AuthContext) {
  const rows = await db
    .select()
    .from(apiTokens)
    .where(eq(apiTokens.userId, ctx.userId))
    .orderBy(desc(apiTokens.createdAt));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    prefix: r.tokenPrefix,
    suffix: r.tokenSuffix,
    // 列表不直接下发完整密钥，仅标识是否存有本人可解密复制的副本
    canCopy: Boolean(r.tokenCiphertext && !r.revokedAt),
    scope: r.scope,
    lastUsedAt: r.lastUsedAt,
    expiresAt: r.expiresAt,
    revokedAt: r.revokedAt,
    createdAt: r.createdAt,
  }));
}

export async function revealApiToken(ctx: AuthContext, tokenId: string) {
  const [row] = await db
    .select()
    .from(apiTokens)
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, ctx.userId)))
    .limit(1);
  if (!row) throw new HttpError(404, '未找到对应密钥');
  if (row.revokedAt) throw new HttpError(400, '已吊销密钥不支持复制');
  if (row.expiresAt && new Date(row.expiresAt).getTime() <= Date.now()) {
    throw new HttpError(400, '已过期密钥不支持复制');
  }
  if (!row.tokenCiphertext) {
    throw new HttpError(404, '该历史密钥未留存加密副本，请重新签发');
  }
  let plaintext: string;
  try {
    plaintext = decryptApiToken(row.tokenCiphertext);
  } catch {
    throw new HttpError(500, '密钥解密失败，请检查服务端 TOKEN_ENC_KEY 配置是否变动');
  }
  // 额外核对哈希，防止主密钥错配返回错误字符串
  if (hashToken(plaintext) !== row.tokenHash) {
    throw new HttpError(500, '密钥完整性校验未通过，请重新签发');
  }
  return { id: row.id, plaintext };
}

export async function revokeApiToken(ctx: AuthContext, tokenId: string) {
  const [row] = await db
    .update(apiTokens)
    .set({ revokedAt: new Date(), tokenCiphertext: null })
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, ctx.userId)))
    .returning();
  if (!row) throw new HttpError(404, '未找到对应密钥');
  return { ok: true, id: row.id };
}

export async function createWorkspaceUser(
  ctx: AuthContext,
  input: { email: string; name: string; password: string; role?: 'admin' | 'member' | 'guest' }
) {
  if (ctx.role !== 'admin') throw new HttpError(403, '仅管理员可添加成员');
  const email = input.email.trim().toLowerCase();
  if (!email || !input.password || input.password.length < 6) {
    throw new HttpError(400, '邮箱不能为空且密码至少 6 位');
  }
  const [row] = await db
    .insert(users)
    .values({
      workspaceId: ctx.workspaceId,
      email,
      name: input.name.trim(),
      displayName: input.name.trim(),
      passwordHash: hashPassword(input.password),
      role: input.role || 'member',
      active: true,
    })
    .returning();
  return sanitizeUser(row);
}

export async function resetUserPassword(ctx: AuthContext, targetUserId: string, newPassword: string) {
  if (ctx.role !== 'admin') throw new HttpError(403, '仅管理员可重置密码');
  if (!newPassword || newPassword.length < 6) throw new HttpError(400, '新密码至少 6 位');
  const [row] = await db
    .update(users)
    .set({ passwordHash: hashPassword(newPassword), updatedAt: new Date() })
    .where(and(eq(users.id, targetUserId), eq(users.workspaceId, ctx.workspaceId)))
    .returning();
  if (!row) throw new HttpError(404, '未找到该成员');
  return sanitizeUser(row);
}

export { DEFAULT_STATES };
