/**
 * Web REST API、签名文件流式上传/下载、轻量 SSE 与系统运维路由
 * 与 /mcp 端点共用同一套领域服务层，保证行为完全一致。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { eq, asc } from 'drizzle-orm';
import { db } from '../db/index.js';
import { files, repositories, triageSchedules, workflowStates } from '../db/schema.js';
import {
  createUserApiToken,
  createWorkspaceUser,
  getWorkspaceStatus,
  initializeWorkspace,
  listUserApiTokens,
  loginWithPassword,
  logoutSession,
  resetUserPassword,
  resolveAuthFromBearer,
  resolveAuthFromSession,
  revealApiToken,
  revokeApiToken,
} from '../services/authService.js';
import { HttpError, eventBus, requireAdmin, requireWrite, type AuthContext } from '../services/context.js';
import { assertTeamAccess } from '../services/accessHelper.js';
import * as core from '../services/coreService.js';
import * as plan from '../services/planningService.js';
import * as ops from '../services/opsService.js';
import { getToolCoverageReport } from '../mcp/registry.js';
import { checkLatestRelease } from '../lib/versionCheck.js';

const SESSION_COOKIE = 'lineargo_session';

async function getAuth(request: FastifyRequest): Promise<AuthContext> {
  const fromBearer = await resolveAuthFromBearer(request.headers.authorization);
  if (fromBearer) {
    return { ...fromBearer, channel: 'web' };
  }
  const cookieToken = (request.cookies || {})[SESSION_COOKIE];
  const fromCookie = await resolveAuthFromSession(cookieToken);
  if (fromCookie) return fromCookie;
  throw new HttpError(401, '未登录，请先登录');
}

function setSessionCookie(reply: FastifyReply, token: string) {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
}

export async function registerApiRoutes(app: FastifyInstance) {
  // ===== 0. 健康检查与初始化状态（公开） =====
  app.get('/api/health', async () => {
    await db.select({ id: workflowStates.id }).from(workflowStates).limit(1);
    return { ok: true, service: 'lineargo', time: new Date().toISOString() };
  });

  app.get('/api/version/check', async (request) => {
    await getAuth(request);
    return checkLatestRelease();
  });

  app.get('/api/bootstrap/status', async (request) => {
    const status = await getWorkspaceStatus();
    if (!status.initialized) return { ...status, authenticated: false };
    const fromCookie = await resolveAuthFromSession((request.cookies || {})[SESSION_COOKIE]);
    return { ...status, authenticated: Boolean(fromCookie) };
  });

  app.post('/api/bootstrap/init', async (request, reply) => {
    const body = (request.body || {}) as Record<string, unknown>;
    const result = await initializeWorkspace({
      workspaceName: String(body.workspaceName || 'LinearGo'),
      adminName: String(body.adminName || '管理员'),
      adminEmail: String(body.adminEmail || ''),
      adminPassword: String(body.adminPassword || ''),
      defaultTeamName: typeof body.defaultTeamName === 'string' ? body.defaultTeamName : undefined,
      defaultTeamKey: typeof body.defaultTeamKey === 'string' ? body.defaultTeamKey : undefined,
    });
    setSessionCookie(reply, result.sessionToken);
    return {
      workspace: result.workspace,
      user: result.user,
      team: result.team,
      initialApiToken: result.initialApiToken,
    };
  });

  // ===== 1. 登录认证与个人 MCP 密钥 =====
  app.post('/api/auth/login', async (request, reply) => {
    const body = (request.body || {}) as Record<string, unknown>;
    const res = await loginWithPassword(
      String(body.email || ''),
      String(body.password || ''),
      request.headers['user-agent']
    );
    setSessionCookie(reply, res.sessionToken);
    return { user: res.user };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const tok = (request.cookies || {})[SESSION_COOKIE];
    if (tok) await logoutSession(tok);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/me', async (request) => {
    const ctx = await getAuth(request);
    return core.getCurrentUser(ctx);
  });

  app.get('/api/tokens', async (request) => listUserApiTokens(await getAuth(request)));
  app.post('/api/tokens', async (request) => {
    const ctx = await getAuth(request);
    const body = (request.body || {}) as Record<string, unknown>;
    return createUserApiToken(ctx, {
      name: String(body.name || '个人密钥'),
      scope: body.scope === 'ro' ? 'ro' : 'rw',
      expiresInDays: typeof body.expiresInDays === 'number' ? body.expiresInDays : null,
    });
  });
  app.post('/api/tokens/:id/reveal', async (request, reply) => {
    const ctx = await getAuth(request);
    const { id } = request.params as { id: string };
    reply.header('Cache-Control', 'no-store');
    return revealApiToken(ctx, id);
  });
  app.delete('/api/tokens/:id', async (request) => {
    const ctx = await getAuth(request);
    const { id } = request.params as { id: string };
    return revokeApiToken(ctx, id);
  });

  // ===== 2. 成员与团队 =====
  app.get('/api/users', async (request) => {
    const ctx = await getAuth(request);
    const q = request.query as { includeInactive?: string };
    return core.listUsers(ctx, { includeInactive: q.includeInactive === 'true' });
  });
  app.post('/api/users', async (request) => {
    const ctx = await getAuth(request);
    const b = (request.body || {}) as Record<string, unknown>;
    return createWorkspaceUser(ctx, {
      email: String(b.email || ''),
      name: String(b.name || ''),
      password: String(b.password || ''),
      role: (b.role as 'admin' | 'member' | 'guest') || 'member',
    });
  });
  app.post('/api/users/:id/reset-password', async (request) => {
    const ctx = await getAuth(request);
    const { id } = request.params as { id: string };
    const b = (request.body || {}) as Record<string, unknown>;
    return resetUserPassword(ctx, id, String(b.password || ''));
  });

  app.get('/api/teams', async (request) => {
    const ctx = await getAuth(request);
    return core.listTeams(ctx, { includeArchived: true });
  });
  app.post('/api/teams', async (request) => core.createTeam(await getAuth(request), (request.body || {}) as Record<string, unknown>));
  app.patch('/api/teams/:id', async (request) => {
    const { id } = request.params as { id: string };
    return core.updateTeam(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), id });
  });
  app.get('/api/teams/:id/members', async (request) => {
    const { id } = request.params as { id: string };
    return core.listTeamMembers(await getAuth(request), { teamId: id });
  });
  app.post('/api/teams/:id/members', async (request) => {
    const { id } = request.params as { id: string };
    return core.addTeamMember(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), teamId: id });
  });
  app.delete('/api/teams/:id/members/:userId', async (request) => {
    const { id, userId } = request.params as { id: string; userId: string };
    return core.removeTeamMember(await getAuth(request), { teamId: id, userId });
  });
  app.get('/api/teams/:id/triage', async (request) => {
    const ctx = await getAuth(request);
    const { id } = request.params as { id: string };
    return core.checkTriageResponsibility(ctx, { teamId: id });
  });
  app.post('/api/teams/:id/triage-schedule', async (request) => {
    const ctx = await getAuth(request);
    requireWrite(ctx);
    const { id } = request.params as { id: string };
    await assertTeamAccess(ctx, id, '无权修改该团队分诊值班');
    const b = (request.body || {}) as Record<string, unknown>;
    const existing = await db.select().from(triageSchedules).where(eq(triageSchedules.teamId, id)).limit(1);
    const memberIds = Array.isArray(b.memberIds) ? b.memberIds.map(String) : [];
    const rotationDays = Number(b.rotationDays || 7);
    if (existing.length > 0) {
      const [row] = await db
        .update(triageSchedules)
        .set({ memberIds, rotationDays, updatedAt: new Date() })
        .where(eq(triageSchedules.id, existing[0].id))
        .returning();
      return row;
    }
    const [row] = await db
      .insert(triageSchedules)
      .values({ teamId: id, memberIds, rotationDays })
      .returning();
    return row;
  });

  // ===== 3. 工单与评论 =====
  app.get('/api/issues', async (request) => {
    const ctx = await getAuth(request);
    const q = request.query as Record<string, string>;
    let filter: Record<string, unknown> | undefined;
    if (q.filter) {
      try {
        filter = JSON.parse(q.filter);
      } catch {
        filter = undefined;
      }
    }
    return core.listIssues(ctx, {
      archiveMode: q.archiveMode || 'active',
      teamId: q.teamId,
      projectId: q.projectId,
      cycleId: q.cycleId,
      stateId: q.stateId,
      assigneeId: q.assigneeId,
      q: q.q,
      filter,
      limit: q.limit ? Number(q.limit) : 100,
      skip: q.skip ? Number(q.skip) : 0,
      orderBy: q.orderBy || 'updatedAt',
      orderDirection: q.orderDirection || 'DESC',
    });
  });
  app.get('/api/issues/:idOrIdent', async (request) => {
    const { idOrIdent } = request.params as { idOrIdent: string };
    return core.getIssueByIdOrIdent(await getAuth(request), idOrIdent);
  });
  app.post('/api/issues', async (request) => core.createIssue(await getAuth(request), (request.body || {}) as Record<string, unknown>));
  app.patch('/api/issues/:id', async (request) => {
    const { id } = request.params as { id: string };
    return core.updateIssue(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), id });
  });
  app.post('/api/issues/bulk', async (request) => core.bulkUpdateIssue(await getAuth(request), (request.body || {}) as Record<string, unknown>));
  app.delete('/api/issues/:id', async (request) => {
    const { id } = request.params as { id: string };
    return core.deleteIssue(await getAuth(request), { id });
  });
  app.post('/api/issues/:id/restore', async (request) => {
    const { id } = request.params as { id: string };
    return core.restoreIssue(await getAuth(request), { id });
  });
  app.post('/api/issues/:id/comments', async (request) => {
    const { id } = request.params as { id: string };
    return core.postComment(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), issueId: id });
  });
  app.patch('/api/comments/:id', async (request) => {
    const { id } = request.params as { id: string };
    return core.editComment(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), id });
  });
  app.post('/api/comments/:id/resolve', async (request) => {
    const { id } = request.params as { id: string };
    return core.resolveComment(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), id });
  });
  app.delete('/api/comments/:id', async (request) => {
    const { id } = request.params as { id: string };
    return core.deleteComment(await getAuth(request), { id });
  });

  // ===== 4. 周期 =====
  app.get('/api/cycles', async (request) => core.listCycles(await getAuth(request), (request.query || {}) as Record<string, unknown>));
  app.post('/api/cycles', async (request) => core.createCycle(await getAuth(request), (request.body || {}) as Record<string, unknown>));
  app.patch('/api/cycles/:id', async (request) => {
    const { id } = request.params as { id: string };
    return core.updateCycle(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), id });
  });

  // ===== 5. 项目、里程碑与进度更新 =====
  app.get('/api/projects', async (request) => plan.listProjects(await getAuth(request), (request.query || {}) as Record<string, unknown>));
  app.post('/api/projects', async (request) => plan.createProject(await getAuth(request), (request.body || {}) as Record<string, unknown>));
  app.patch('/api/projects/:id', async (request) => {
    const { id } = request.params as { id: string };
    return plan.updateProject(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), id });
  });
  app.delete('/api/projects/:id', async (request) => {
    const { id } = request.params as { id: string };
    return plan.deleteProject(await getAuth(request), { id });
  });
  app.post('/api/projects/:id/restore', async (request) => {
    const { id } = request.params as { id: string };
    return plan.restoreProject(await getAuth(request), { id });
  });
  app.post('/api/projects/:id/slack-channel', async (request) => {
    const { id } = request.params as { id: string };
    return plan.createProjectSlackChannel(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), projectId: id });
  });
  app.post('/api/projects/:id/milestones', async (request) => {
    const { id } = request.params as { id: string };
    return plan.createProjectMilestone(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), projectId: id });
  });
  app.patch('/api/milestones/:id', async (request) => {
    const { id } = request.params as { id: string };
    return plan.updateProjectMilestone(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), id });
  });
  app.delete('/api/milestones/:id', async (request) => {
    const { id } = request.params as { id: string };
    return plan.deleteProjectMilestone(await getAuth(request), { id });
  });
  app.get('/api/projects/:id/updates', async (request) => {
    const { id } = request.params as { id: string };
    return plan.listProjectUpdates(await getAuth(request), { projectId: id });
  });
  app.post('/api/projects/:id/updates', async (request) => {
    const { id } = request.params as { id: string };
    return plan.createProjectUpdate(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), projectId: id });
  });
  app.get('/api/projects/:id/update-draft', async (request) => {
    const { id } = request.params as { id: string };
    return plan.getProjectUpdateDraft(await getAuth(request), { projectId: id });
  });
  app.put('/api/projects/:id/update-draft', async (request) => {
    const { id } = request.params as { id: string };
    return plan.upsertProjectUpdateDraft(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), projectId: id });
  });

  // ===== 6. 标签、文档、模板、视图、主页资源 =====
  app.get('/api/labels/:scope', async (request) => {
    const { scope } = request.params as { scope: 'issue' | 'project' | 'initiative' };
    const q = request.query as { includeRetired?: string };
    return plan.listLabelsByScope(await getAuth(request), scope, { includeRetired: q.includeRetired === 'true' });
  });
  app.post('/api/labels/:scope', async (request) => {
    const { scope } = request.params as { scope: 'issue' | 'project' | 'initiative' };
    return plan.createLabelByScope(await getAuth(request), scope, (request.body || {}) as Record<string, unknown>);
  });
  app.post('/api/labels/:scope/:id/retire', async (request) => {
    const { scope, id } = request.params as { scope: 'issue' | 'project' | 'initiative'; id: string };
    return plan.retireLabelByScope(await getAuth(request), scope, { id });
  });
  app.post('/api/labels/:scope/:id/restore', async (request) => {
    const { scope, id } = request.params as { scope: 'issue' | 'project' | 'initiative'; id: string };
    return plan.restoreLabelByScope(await getAuth(request), scope, { id });
  });
  app.post('/api/labels/:scope/merge', async (request) => {
    const { scope } = request.params as { scope: 'issue' | 'project' | 'initiative' };
    return plan.mergeLabelsByScope(await getAuth(request), scope, (request.body || {}) as Record<string, unknown>);
  });
  app.delete('/api/labels/:scope/:id', async (request) => {
    const { scope, id } = request.params as { scope: 'issue' | 'project' | 'initiative'; id: string };
    return plan.deleteLabelByScope(await getAuth(request), scope, { id });
  });

  app.get('/api/documents', async (request) => plan.listDocuments(await getAuth(request), (request.query || {}) as Record<string, unknown>));
  app.post('/api/documents', async (request) => plan.createDocument(await getAuth(request), (request.body || {}) as Record<string, unknown>));
  app.patch('/api/documents/:id', async (request) => {
    const { id } = request.params as { id: string };
    return plan.updateDocument(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), id });
  });
  app.delete('/api/documents/:id', async (request) => {
    const { id } = request.params as { id: string };
    return plan.deleteDocument(await getAuth(request), { id });
  });
  app.post('/api/documents/:id/restore', async (request) => {
    const { id } = request.params as { id: string };
    return plan.restoreDocument(await getAuth(request), { id });
  });
  app.post('/api/documents/:id/share', async (request) => {
    const { id } = request.params as { id: string };
    return plan.shareDocument(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), id });
  });

  app.get('/api/templates/:scope', async (request) => {
    const { scope } = request.params as { scope: 'issue' | 'project' | 'document' };
    return plan.listTemplatesByScope(await getAuth(request), scope);
  });
  app.post('/api/templates/:scope', async (request) => {
    const { scope } = request.params as { scope: 'issue' | 'project' | 'document' };
    return plan.createTemplateByScope(await getAuth(request), scope, (request.body || {}) as Record<string, unknown>);
  });
  app.delete('/api/templates/:scope/:id', async (request) => {
    const { scope, id } = request.params as { scope: 'issue' | 'project' | 'document'; id: string };
    return plan.deleteTemplateByScope(await getAuth(request), scope, { id });
  });

  app.get('/api/views/:targetType', async (request) => {
    const { targetType } = request.params as { targetType: 'issue' | 'project' };
    return plan.listCustomViewsByType(await getAuth(request), targetType);
  });
  app.post('/api/views/:targetType', async (request) => {
    const { targetType } = request.params as { targetType: 'issue' | 'project' };
    return plan.createCustomViewByType(await getAuth(request), targetType, (request.body || {}) as Record<string, unknown>);
  });
  app.delete('/api/views/:targetType/:id', async (request) => {
    const { targetType, id } = request.params as { targetType: 'issue' | 'project'; id: string };
    return plan.deleteCustomViewByType(await getAuth(request), targetType, { id });
  });

  app.get('/api/resources/:scope', async (request) => {
    const { scope } = request.params as { scope: 'team' | 'workspace' };
    return plan.listResourcesByScope(await getAuth(request), scope, (request.query || {}) as Record<string, unknown>);
  });
  app.post('/api/resources/:scope', async (request) => {
    const { scope } = request.params as { scope: 'team' | 'workspace' };
    return plan.createResourceByScope(await getAuth(request), scope, (request.body || {}) as Record<string, unknown>);
  });
  app.delete('/api/resources/:scope/:id', async (request) => {
    const { scope, id } = request.params as { scope: 'team' | 'workspace'; id: string };
    return plan.deleteResourceByScope(await getAuth(request), scope, { id });
  });

  // ===== 7. 检索、通知、提醒、自动化、评审、技能 =====
  app.get('/api/search', async (request) => {
    const ctx = await getAuth(request);
    const q = request.query as { q?: string; entityType?: string };
    return ops.searchEntities(ctx, {
      entityType: q.entityType || 'Combined',
      queries: q.q ? [q.q] : [],
    });
  });

  app.get('/api/inbox', async (request) => ops.listInboxNotifications(await getAuth(request), (request.query || {}) as Record<string, unknown>));
  app.patch('/api/inbox/:id', async (request) => {
    const { id } = request.params as { id: string };
    return ops.updateInboxNotification(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), id });
  });
  app.post('/api/reminders', async (request) => ops.setReminder(await getAuth(request), (request.body || {}) as Record<string, unknown>));

  app.get('/api/automations', async (request) => ops.listAutomations(await getAuth(request)));
  app.post('/api/automations', async (request) => ops.createAutomation(await getAuth(request), (request.body || {}) as Record<string, unknown>));
  app.patch('/api/automations/:id', async (request) => {
    const { id } = request.params as { id: string };
    return ops.editAutomation(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), id });
  });
  app.post('/api/automations/:id/run', async (request) => {
    const { id } = request.params as { id: string };
    return ops.runAutomation(await getAuth(request), { id });
  });
  app.delete('/api/automations/:id', async (request) => {
    const { id } = request.params as { id: string };
    return ops.deleteAutomation(await getAuth(request), { id });
  });

  app.get('/api/repositories', async (request) => {
    const ctx = await getAuth(request);
    return db.select().from(repositories).where(eq(repositories.workspaceId, ctx.workspaceId)).orderBy(asc(repositories.createdAt));
  });
  app.post('/api/repositories', async (request) => {
    const ctx = await getAuth(request);
    requireWrite(ctx);
    const b = (request.body || {}) as Record<string, unknown>;
    const [row] = await db
      .insert(repositories)
      .values({
        workspaceId: ctx.workspaceId,
        name: String(b.name || 'local-repo'),
        provider: String(b.provider || 'local'),
        remoteUrl: typeof b.remoteUrl === 'string' ? b.remoteUrl : null,
        defaultBranch: String(b.defaultBranch || 'main'),
      })
      .returning();
    return row;
  });

  app.get('/api/review', async (request) => {
    const ctx = await getAuth(request);
    const [criteria, risk] = await Promise.all([ops.listReviewCriteria(ctx), ops.getRiskAssessment(ctx)]);
    return { ...criteria, risk };
  });
  app.post('/api/review/criteria', async (request) => ops.saveReviewCriterion(await getAuth(request), (request.body || {}) as Record<string, unknown>));
  app.delete('/api/review/criteria/:id', async (request) => {
    const { id } = request.params as { id: string };
    return ops.deleteReviewCriterion(await getAuth(request), { id });
  });
  app.put('/api/review/risk', async (request) => ops.updateRiskAssessment(await getAuth(request), (request.body || {}) as Record<string, unknown>));
  app.post('/api/review/rerun', async (request) => ops.rerunPullRequestReview(await getAuth(request), (request.body || {}) as Record<string, unknown>));
  app.post('/api/review/findings/:id', async (request) => {
    const { id } = request.params as { id: string };
    return ops.updatePullRequestReviewFinding(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), findingId: id });
  });

  app.get('/api/skills', async (request) => ops.listUserSkills(await getAuth(request)));
  app.post('/api/skills', async (request) => ops.createUserSkill(await getAuth(request), (request.body || {}) as Record<string, unknown>));
  app.patch('/api/skills/:id', async (request) => {
    const { id } = request.params as { id: string };
    return ops.updateUserSkill(await getAuth(request), { ...((request.body || {}) as Record<string, unknown>), id });
  });
  app.delete('/api/skills/:id', async (request) => {
    const { id } = request.params as { id: string };
    return ops.deleteUserSkill(await getAuth(request), { id });
  });

  // ===== 8. 文件上传/下载（局域网极简令牌流） =====
  app.post('/api/files/prepare', async (request) => ops.prepareFileUpload(await getAuth(request), (request.body || {}) as Record<string, unknown>));

  app.put('/api/files/upload/:token', async (request, reply) => {
    const { token } = request.params as { token: string };
    const [row] = await db.select().from(files).where(eq(files.uploadToken, token)).limit(1);
    if (!row || row.status === 'ready') {
      throw new HttpError(404, '上传令牌无效或已使用');
    }
    const maxBytes = ops.getMaxUploadBytes();
    const safeName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${path.basename(row.filename).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const targetPath = ops.safeResolveUploadPath(safeName);

    const hash = crypto.createHash('sha256');
    let written = 0;

    const bodyBuf = Buffer.isBuffer(request.body)
      ? request.body
      : typeof request.body === 'string'
      ? Buffer.from(request.body, 'utf8')
      : null;

    if (bodyBuf) {
      if (bodyBuf.length > maxBytes) throw new HttpError(413, '文件超过单文件大小上限');
      hash.update(bodyBuf);
      written = bodyBuf.length;
      fs.writeFileSync(targetPath, bodyBuf);
    } else {
      await new Promise<void>((resolve, reject) => {
        const ws = fs.createWriteStream(targetPath);
        request.raw.on('data', (chunk: Buffer) => {
          written += chunk.length;
          if (written > maxBytes) {
            ws.destroy();
            fs.rmSync(targetPath, { force: true });
            reject(new HttpError(413, '文件超过单文件大小上限'));
            return;
          }
          hash.update(chunk);
        });
        request.raw.on('error', reject);
        ws.on('error', reject);
        ws.on('finish', resolve);
        request.raw.pipe(ws);
      });
    }

    const sha256 = hash.digest('hex');
    const [updated] = await db
      .update(files)
      .set({
        storagePath: safeName,
        size: written,
        sha256,
        status: 'ready',
        uploadToken: null,
      })
      .where(eq(files.id, row.id))
      .returning();

    return reply.send({ ok: true, id: updated.id, size: written, sha256, assetUrl: `/api/files/${updated.id}` });
  });

  app.get('/api/files/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    // 防路径穿越：严格校验 UUID 格式
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new HttpError(400, '非法文件 ID');
    }
    const [row] = await db.select().from(files).where(eq(files.id, id)).limit(1);
    if (!row || row.status !== 'ready' || !row.storagePath) {
      throw new HttpError(404, '文件不存在或尚未完成上传');
    }
    const fullPath = ops.safeResolveUploadPath(row.storagePath);
    if (!fs.existsSync(fullPath)) throw new HttpError(404, '本地存储文件已丢失');

    const safeMime =
      row.mimeType.includes('html') || row.mimeType.includes('javascript')
        ? 'application/octet-stream'
        : row.mimeType;
    reply.header('Content-Type', safeMime);
    reply.header('X-Content-Type-Options', 'nosniff');
    if (safeMime === 'application/octet-stream') {
      reply.header('Content-Disposition', `attachment; filename="${encodeURIComponent(row.filename)}"`);
    }
    return reply.send(fs.createReadStream(fullPath));
  });

  app.post('/api/attachments', async (request) => ops.createAttachmentFromUpload(await getAuth(request), (request.body || {}) as Record<string, unknown>));

  // ===== 9. 历史数据迁移、工具覆盖率、反馈与备份状态 =====
  app.get('/api/system/tools', async (request) => {
    await getAuth(request);
    return getToolCoverageReport();
  });

  app.get('/api/system/feedback', async (request) => ops.listFeedbackReports(await getAuth(request)));

  app.get('/api/system/backup-status', async (request) => {
    const ctx = await getAuth(request);
    requireAdmin(ctx);
    const statusPath = process.env.BACKUP_STATUS_FILE || path.resolve(process.cwd(), 'backups/latest.json');
    if (!fs.existsSync(statusPath)) {
      return { configured: false, lastBackupAt: null, status: 'none' };
    }
    return JSON.parse(fs.readFileSync(statusPath, 'utf8'));
  });

  app.get('/api/migrations', async (request) => ops.listImportBatches(await getAuth(request)));
  app.post('/api/migrations/preview', async (request) => {
    const ctx = await getAuth(request);
    const body = (request.body || {}) as {
      sourceName?: string;
      conflictPolicy?: 'newer' | 'source' | 'local';
      bundle?: ops.MigrationBundle;
    };
    return ops.previewMigration(
      ctx,
      body.sourceName || 'linear-import.json',
      body.bundle || {},
      body.conflictPolicy || 'newer'
    );
  });
  app.post('/api/migrations/:id/run', async (request) => {
    const { id } = request.params as { id: string };
    return ops.runMigrationBatch(await getAuth(request), id);
  });

  // ===== 10. 轻量 SSE 变更通知（仅发失效提示，前端按需局部刷新） =====
  app.get('/api/events', async (request, reply) => {
    await getAuth(request);
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    const onChange = (payload: unknown) => {
      reply.raw.write(`event: change\ndata: ${JSON.stringify(payload)}\n\n`);
    };
    const ping = setInterval(() => {
      reply.raw.write(': ping\n\n');
    }, 25000);
    eventBus.on('change', onChange);
    request.raw.on('close', () => {
      clearInterval(ping);
      eventBus.off('change', onChange);
    });
  });
}
