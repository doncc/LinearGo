/**
 * 检索、通知、文件媒体、辅助说明、自动化、代码评审、AI 技能与历史数据迁移服务
 * 覆盖 M4 36 个 MCP 工具 + 文件流式读写 + 极简幂等数据迁移引擎。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  BUILTIN_COLORS,
  BUILTIN_ICONS,
  DEFERRED_ENTITY_TYPES,
  ENTITY_TYPE_DESCRIPTORS,
  SKILL_GUIDES,
} from '@lineargo/contracts';
import { applySelection, unwrapRef, withDegradedNotice } from '@lineargo/domain';
import { db } from '../db/index.js';
import {
  issues,
  issueDrafts,
  projects,
  projectDrafts,
  documents,
  users,
  teams,
  labels,
  customViews,
  documentShares,
  userSkills,
  reviewFindings,
  reviewCriteria,
  riskAssessmentConfigs,
  repositories,
  automations,
  automationRuns,
  inboxNotifications,
  reminders,
  files,
  attachments,
  localFeedbackReports,
  importBatches,
  externalIdMaps,
  workflowStates,
  projectMilestones,
  projectTeams,
  cycles,
  comments,
  entityLabels,
  teamMembers,
} from '../db/schema.js';
import {
  LocalDocsAdapter,
  LocalFeedbackAdapter,
  LocalGitReviewAdapter,
} from '../adapters/localAdapters.js';
import { generateUploadToken, hashPassword } from '../lib/crypto.js';
import {
  HttpError,
  getDefaultWorkspaceId,
  isReminderDue,
  isSnoozedActive,
  requireAdmin,
  requireWrite,
  type AuthContext,
} from './context.js';
import { sanitizeUser } from './authService.js';
import { hydrateIssues, allocateIssueIdentifier } from './coreService.js';
import { isFieldSelected } from './activityHelper.js';
import { resolveIssueId, resolveTeamId } from './resolver.js';
import {
  canAccessDocument,
  canAccessTeam,
  canAccessUser,
  getAccessibleProjectIds,
  getAccessibleTeamIds,
  getAccessibleUserIds,
  isWorkspaceAdmin,
} from './accessHelper.js';
import {
  computeInboxAssignmentMeta,
  type BriefAssignee,
  type InboxIssueSnapshot,
} from './assignmentHelper.js';

const docsAdapter = new LocalDocsAdapter();
const feedbackAdapter = new LocalFeedbackAdapter(getDefaultWorkspaceId);
const gitReviewAdapter = new LocalGitReviewAdapter();

export function getUploadDir(): string {
  const dir = process.env.UPLOAD_DIR || path.resolve(process.cwd(), 'uploads');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getMaxUploadBytes(): number {
  const mb = Number(process.env.MAX_UPLOAD_MB || 100);
  return Math.max(1, mb) * 1024 * 1024;
}

// 防止路径穿越：校验存储文件名只包含安全字符且位于 uploadDir 下
export function safeResolveUploadPath(filename: string): string {
  const base = path.basename(filename);
  if (!base || base !== filename || base.includes('..') || base.includes('\0')) {
    throw new HttpError(400, '非法文件路径');
  }
  const root = path.resolve(getUploadDir());
  const full = path.resolve(root, base);
  if (!full.startsWith(root + path.sep)) {
    throw new HttpError(400, '检测到路径穿越，已拒绝');
  }
  return full;
}

// ============== 1. 全局检索与结构描述（3 个接口） ==============
export async function describeEntityTypes(input: Record<string, unknown>) {
  const types = Array.isArray(input.types) ? input.types.map(String) : Object.keys(ENTITY_TYPE_DESCRIPTORS);
  return {
    types: types.map((t) => ENTITY_TYPE_DESCRIPTORS[t] || { type: t, implemented: false, summary: '未知实体类型', fields: [] }),
  };
}

export async function searchEntities(ctx: AuthContext, input: Record<string, unknown>) {
  const entityType = String(input.entityType || 'Combined');
  const queries = Array.isArray(input.queries) ? input.queries.map((q) => String(q).toLowerCase().trim()).filter(Boolean) : [];
  const includeArchived = Boolean(input.includeArchived);
  const offset = typeof input.offset === 'number' ? Math.max(0, input.offset) : 0;

  if (DEFERRED_ENTITY_TYPES.has(entityType)) {
    return withDegradedNotice(
      { entityType, items: [], total: 0, offset },
      'deferred-module',
      `实体类型 ${entityType} 属于延后功能，当前暂未开放，返回空集合。`
    );
  }

  const matchesQuery = (...vals: Array<string | null | undefined>) => {
    if (queries.length === 0) return true;
    const joined = vals.filter(Boolean).join(' ').toLowerCase();
    return queries.some((q) => joined.includes(q));
  };

  const results: Array<{ type: string; id: string; title: string; subtitle?: string; data: Record<string, unknown> }> = [];
  const want = (t: string) => entityType === 'Combined' || entityType === t;
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  const accessibleProjectIds = await getAccessibleProjectIds(ctx, accessibleTeamIds);
  const accessibleUserIds = await getAccessibleUserIds(ctx, accessibleTeamIds);

  if (want('Issue')) {
    if (accessibleTeamIds === null || accessibleTeamIds.size > 0) {
      const rows = await db
        .select()
        .from(issues)
        .where(includeArchived ? eq(issues.workspaceId, ctx.workspaceId) : and(eq(issues.workspaceId, ctx.workspaceId), isNull(issues.trashedAt)))
        .orderBy(desc(issues.updatedAt))
        .limit(200);
      for (const r of rows) {
        if (!canAccessTeam(accessibleTeamIds, r.teamId)) continue;
        if (matchesQuery(r.identifier, r.title, r.description)) {
          results.push({ type: 'Issue', id: r.id, title: `${r.identifier} ${r.title}`, data: r as unknown as Record<string, unknown> });
        }
      }
    }
  }
  if (want('Project')) {
    if (accessibleProjectIds === null || accessibleProjectIds.size > 0) {
      const rows = await db.select().from(projects).where(and(eq(projects.workspaceId, ctx.workspaceId), isNull(projects.trashedAt)));
      for (const r of rows) {
        if (accessibleProjectIds !== null && !accessibleProjectIds.has(r.id)) continue;
        if (matchesQuery(r.name, r.slug, r.description, r.content)) {
          results.push({ type: 'Project', id: r.id, title: r.name, data: r as unknown as Record<string, unknown> });
        }
      }
    }
  }
  if (want('Document')) {
    const rows = await db.select().from(documents).where(and(eq(documents.workspaceId, ctx.workspaceId), isNull(documents.trashedAt)));
    const shares = await db.select().from(documentShares).where(eq(documentShares.userId, ctx.userId));
    const sharedDocIds = new Set(shares.map((s) => s.documentId));
    for (const r of rows) {
      if (!canAccessDocument(ctx, r, accessibleTeamIds, accessibleProjectIds, sharedDocIds, r.id)) continue;
      if (matchesQuery(r.title, r.content)) {
        results.push({ type: 'Document', id: r.id, title: r.title, data: r as unknown as Record<string, unknown> });
      }
    }
  }
  if (want('Team')) {
    if (accessibleTeamIds === null || accessibleTeamIds.size > 0) {
      const rows = await db.select().from(teams).where(eq(teams.workspaceId, ctx.workspaceId));
      for (const r of rows) {
        if (!canAccessTeam(accessibleTeamIds, r.id)) continue;
        if (matchesQuery(r.key, r.name, r.description)) {
          results.push({ type: 'Team', id: r.id, title: `${r.key} · ${r.name}`, data: r as unknown as Record<string, unknown> });
        }
      }
    }
  }
  if (want('User')) {
    const rows = await db.select().from(users).where(eq(users.workspaceId, ctx.workspaceId));
    for (const r of rows) {
      if (!canAccessUser(accessibleUserIds, r.id)) continue;
      if (matchesQuery(r.name, r.email)) {
        const s = sanitizeUser(r);
        results.push({ type: 'User', id: r.id, title: r.name, subtitle: r.email, data: s as unknown as Record<string, unknown> });
      }
    }
  }
  if (want('IssueLabel') || want('ProjectLabel')) {
    const rows = await db.select().from(labels).where(and(eq(labels.workspaceId, ctx.workspaceId), isNull(labels.deletedAt)));
    for (const r of rows) {
      if (r.teamId && !canAccessTeam(accessibleTeamIds, r.teamId)) continue;
      const t = r.scope === 'project' ? 'ProjectLabel' : 'IssueLabel';
      if (want(t) && matchesQuery(r.name, r.description)) {
        results.push({ type: t, id: r.id, title: r.name, data: r as unknown as Record<string, unknown> });
      }
    }
  }
  if (want('CustomView')) {
    const rows = await db.select().from(customViews).where(eq(customViews.workspaceId, ctx.workspaceId));
    for (const r of rows) {
      if (!isWorkspaceAdmin(ctx)) {
        if (r.parentType === 'team' && !canAccessTeam(accessibleTeamIds, r.parentId)) continue;
        if (r.parentType === 'user' && r.parentId !== ctx.userId && r.createdById !== ctx.userId) continue;
      }
      if (matchesQuery(r.name, r.description)) {
        results.push({ type: 'CustomView', id: r.id, title: r.name, data: r as unknown as Record<string, unknown> });
      }
    }
  }
  if (want('AiPrompt')) {
    const rows = await db.select().from(userSkills).where(eq(userSkills.workspaceId, ctx.workspaceId));
    for (const r of rows) {
      if (matchesQuery(r.title, r.body)) {
        results.push({ type: 'AiPrompt', id: r.id, title: r.title, data: r as unknown as Record<string, unknown> });
      }
    }
  }
  if (want('IssueDraft')) {
    const rows = await db.select().from(issueDrafts).where(eq(issueDrafts.workspaceId, ctx.workspaceId));
    for (const r of rows) {
      if (matchesQuery(r.title)) {
        results.push({ type: 'IssueDraft', id: r.id, title: r.title, data: r as unknown as Record<string, unknown> });
      }
    }
  }
  if (want('ProjectDraft')) {
    const rows = await db.select().from(projectDrafts).where(eq(projectDrafts.workspaceId, ctx.workspaceId));
    for (const r of rows) {
      if (matchesQuery(r.name)) {
        results.push({ type: 'ProjectDraft', id: r.id, title: r.name, data: r as unknown as Record<string, unknown> });
      }
    }
  }
  if (want('PullRequest')) {
    const rows = await db.select().from(reviewFindings).where(eq(reviewFindings.workspaceId, ctx.workspaceId));
    for (const r of rows) {
      if (matchesQuery(r.prIdentifier, r.title, r.body)) {
        results.push({ type: 'PullRequest', id: r.id, title: `${r.prIdentifier} ${r.title}`, data: r as unknown as Record<string, unknown> });
      }
    }
  }

  return {
    entityType,
    total: results.length,
    offset,
    items: results.slice(offset, offset + 30),
  };
}

export async function retrieveEntities(ctx: AuthContext, input: Record<string, unknown>) {
  const refs = Array.isArray(input.entities) ? (input.entities as Array<Record<string, unknown>>) : [];
  const selectByType = (input.selectByType || {}) as Record<string, Record<string, unknown>>;
  const results = [];
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  const accessibleProjectIds = await getAccessibleProjectIds(ctx, accessibleTeamIds);
  const sharedDocIds = new Set(
    (await db.select({ documentId: documentShares.documentId }).from(documentShares).where(eq(documentShares.userId, ctx.userId))).map(
      (s) => s.documentId
    )
  );

  for (const r of refs) {
    const type = String(r.type || 'Issue');
    const idOrRef = r.id || r.identifier || r.slug || r.url || r;
    const select = selectByType[type];
    try {
      if (type === 'Issue') {
        const iid = await resolveIssueId(idOrRef);
        if (iid) {
          const [row] = await db
            .select()
            .from(issues)
            .where(and(eq(issues.id, iid), eq(issues.workspaceId, ctx.workspaceId)))
            .limit(1);
          if (row && canAccessTeam(accessibleTeamIds, row.teamId)) {
            // 未传字段筛选或显式勾选 comments 时加载评论；明确裁剪且不包含 comments 时跳过查询
            const includeComments = !select || isFieldSelected(select, 'comments');
            const [hyd] = await hydrateIssues([row], { includeComments });
            results.push({ type, data: select ? applySelection(hyd as unknown as Record<string, unknown>, select) : hyd });
            continue;
          }
        }
      } else if (type === 'Project') {
        const pid = unwrapRef(idOrRef)?.id;
        if (pid) {
          const [row] = await db.select().from(projects).where(eq(projects.id, pid)).limit(1);
          if (row && row.workspaceId === ctx.workspaceId && (accessibleProjectIds === null || accessibleProjectIds.has(row.id))) {
            results.push({ type, data: select ? applySelection(row as unknown as Record<string, unknown>, select) : row });
            continue;
          }
        }
      } else if (type === 'Document') {
        const did = unwrapRef(idOrRef)?.id;
        if (did) {
          const [row] = await db.select().from(documents).where(eq(documents.id, did)).limit(1);
          if (
            row &&
            row.workspaceId === ctx.workspaceId &&
            canAccessDocument(ctx, row, accessibleTeamIds, accessibleProjectIds, sharedDocIds, row.id)
          ) {
            results.push({ type, data: select ? applySelection(row as unknown as Record<string, unknown>, select) : row });
            continue;
          }
        }
      } else if (type === 'Team') {
        const tid = await resolveTeamId(ctx.workspaceId, idOrRef);
        if (tid && canAccessTeam(accessibleTeamIds, tid)) {
          const [row] = await db.select().from(teams).where(eq(teams.id, tid)).limit(1);
          if (row) {
            results.push({ type, data: row });
            continue;
          }
        }
      }
    } catch {
      /* 单个实体未找到不影响整批 */
    }
    results.push({ type, ref: r, found: false });
  }
  return { entities: results };
}

// ============== 2. 收件箱与提醒（3 个接口） ==============
export async function listInboxNotifications(ctx: AuthContext, input?: Record<string, unknown>) {
  const includeArchived = Boolean(input?.includeArchived);
  const rows = await db
    .select()
    .from(inboxNotifications)
    .where(includeArchived ? eq(inboxNotifications.userId, ctx.userId) : and(eq(inboxNotifications.userId, ctx.userId), isNull(inboxNotifications.archivedAt)))
    .orderBy(desc(inboxNotifications.createdAt));

  // 读取时批量回查工单指派类通知的实时归属（兼容存量历史通知，零 DDL，严格按团队权限隔离）
  const assignedIssueIds = [
    ...new Set(
      rows
        .filter((r) => r.entityType === 'Issue' && r.type === 'issue_assigned')
        .map((r) => r.entityId)
    ),
  ];

  const issueSnapshotMap = new Map<string, InboxIssueSnapshot>();
  const assigneesById = new Map<string, BriefAssignee>();
  let accessibleTeamIds: Set<string> | null = null;

  if (assignedIssueIds.length > 0) {
    accessibleTeamIds = await getAccessibleTeamIds(ctx);
    const issueRows = await db
      .select({
        id: issues.id,
        identifier: issues.identifier,
        teamId: issues.teamId,
        assigneeId: issues.assigneeId,
        trashedAt: issues.trashedAt,
      })
      .from(issues)
      .where(and(eq(issues.workspaceId, ctx.workspaceId), inArray(issues.id, assignedIssueIds)));

    const visibleAssigneeIds = new Set<string>();
    for (const iss of issueRows) {
      issueSnapshotMap.set(iss.id, iss);
      if (canAccessTeam(accessibleTeamIds, iss.teamId) && !iss.trashedAt && iss.assigneeId) {
        visibleAssigneeIds.add(iss.assigneeId);
      }
    }

    if (visibleAssigneeIds.size > 0) {
      const userRows = await db
        .select({ id: users.id, name: users.name, displayName: users.displayName })
        .from(users)
        .where(inArray(users.id, [...visibleAssigneeIds]));
      for (const u of userRows) {
        assigneesById.set(u.id, {
          id: u.id,
          name: u.name,
          displayName: u.displayName,
        });
      }
    }
  }

  const dueReminders = await db.select().from(reminders).where(eq(reminders.userId, ctx.userId)).orderBy(desc(reminders.remindAt));
  return {
    nodes: rows.map((r) => {
      const base = {
        ...r,
        isRead: Boolean(r.readAt),
        isArchived: Boolean(r.archivedAt),
        isSnoozed: isSnoozedActive(r.snoozedUntilAt),
      };
      if (r.entityType !== 'Issue' || r.type !== 'issue_assigned') {
        return base;
      }
      const snapshot = issueSnapshotMap.get(r.entityId);
      const canAccess = snapshot ? canAccessTeam(accessibleTeamIds, snapshot.teamId) : false;
      const meta = computeInboxAssignmentMeta({
        recipientUserId: ctx.userId,
        issue: snapshot,
        canAccess,
        assigneesById,
      });
      return { ...base, ...meta };
    }),
    reminders: dueReminders.map((rm) => ({
      ...rm,
      isDue: isReminderDue(rm.remindAt, rm.dismissedAt),
    })),
  };
}

export async function updateInboxNotification(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.notification || input.id)?.id;
  if (!id) throw new HttpError(400, '缺少通知 ID');
  const patch: Record<string, unknown> = {};
  if (input.isRead !== undefined) patch.readAt = input.isRead ? new Date() : null;
  if (input.isArchived !== undefined) patch.archivedAt = input.isArchived ? new Date() : null;
  if (input.snoozedUntilAt !== undefined) patch.snoozedUntilAt = input.snoozedUntilAt ? new Date(String(input.snoozedUntilAt)) : null;
  const [row] = await db
    .update(inboxNotifications)
    .set(patch)
    .where(and(eq(inboxNotifications.id, id), eq(inboxNotifications.userId, ctx.userId)))
    .returning();
  if (!row) throw new HttpError(404, '通知不存在');
  return row;
}

export async function setReminder(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const ref = unwrapRef(input.entity);
  const entityType = ref?.type || 'Issue';
  const entityId = ref?.id || (entityType === 'Issue' ? await resolveIssueId(input.entity) : null);
  if (!entityId) throw new HttpError(400, '无法识别提醒挂载对象');
  if (!input.remindAt) {
    await db.delete(reminders).where(and(eq(reminders.userId, ctx.userId), eq(reminders.entityId, entityId)));
    return { ok: true, cleared: true };
  }
  const [row] = await db
    .insert(reminders)
    .values({
      userId: ctx.userId,
      entityType,
      entityId,
      remindAt: new Date(String(input.remindAt)),
      comment: typeof input.comment === 'string' ? input.comment : null,
    })
    .returning();
  return row;
}

// ============== 3. 文件、附件与图片（7 个接口） ==============
export async function prepareFileUpload(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const size = Number(input.size || 0);
  if (size > getMaxUploadBytes()) {
    throw new HttpError(413, `文件大小超过局域网单文件上限（${Math.round(getMaxUploadBytes() / 1024 / 1024)} MB）`);
  }
  const uploadToken = generateUploadToken();
  const [row] = await db
    .insert(files)
    .values({
      workspaceId: ctx.workspaceId,
      uploaderId: ctx.userId,
      filename: path.basename(String(input.filename || 'file')),
      mimeType: String(input.contentType || 'application/octet-stream'),
      size,
      uploadToken,
      status: 'pending',
    })
    .returning();
  const relativeUploadUrl = `/api/files/upload/${uploadToken}`;
  const relativeAssetUrl = `/api/files/${row.id}`;
  return {
    fileId: row.id,
    uploadUrl: relativeUploadUrl,
    assetUrl: relativeAssetUrl,
    headers: { 'Content-Type': row.mimeType },
  };
}

export async function createFileFromContent(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const name = path.basename(String(input.name || 'file.txt'));
  const encoding = String(input.encoding || 'utf8');
  const rawContent = String(input.content || '');
  const buffer = encoding === 'base64' ? Buffer.from(rawContent, 'base64') : Buffer.from(rawContent, 'utf8');
  if (buffer.length > getMaxUploadBytes()) {
    throw new HttpError(413, '文件内容超过单文件上限');
  }
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const storedName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const fullPath = safeResolveUploadPath(storedName);
  fs.writeFileSync(fullPath, buffer);
  const [row] = await db
    .insert(files)
    .values({
      workspaceId: ctx.workspaceId,
      uploaderId: ctx.userId,
      filename: name,
      mimeType: String(input.mimeType || 'text/plain; charset=utf-8'),
      size: buffer.length,
      sha256,
      storagePath: storedName,
      status: 'ready',
    })
    .returning();
  return { id: row.id, name: row.filename, size: row.size, sha256: row.sha256, assetUrl: `/api/files/${row.id}` };
}

export async function createAttachmentFromUpload(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const issueId = await resolveIssueId(input.issue);
  if (!issueId) throw new HttpError(400, '缺少目标工单');
  const assetUrl = String(input.assetUrl || '');
  const m = assetUrl.match(/\/api\/files\/([0-9a-f-]{36})/i);
  const [row] = await db
    .insert(attachments)
    .values({
      entityType: 'Issue',
      entityId: issueId,
      fileId: m ? m[1] : null,
      url: assetUrl,
      title: typeof input.title === 'string' ? input.title : null,
      subtitle: typeof input.subtitle === 'string' ? input.subtitle : null,
    })
    .returning();
  return row;
}

export async function deleteAttachment(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.attachment || input.id)?.id;
  if (!id) throw new HttpError(400, '缺少附件 ID');
  await db.delete(attachments).where(eq(attachments.id, id));
  return { ok: true, id };
}

export async function readFileMeta(ctx: AuthContext, input: Record<string, unknown>) {
  const id = unwrapRef(input.file || input.id || input.fileId)?.id || String(input.url || '').match(/\/api\/files\/([0-9a-f-]{36})/i)?.[1];
  if (!id) throw new HttpError(400, '缺少文件 ID');
  const [row] = await db.select().from(files).where(eq(files.id, id)).limit(1);
  if (!row || !row.storagePath) throw new HttpError(404, '文件不存在');
  const fullPath = safeResolveUploadPath(row.storagePath);
  const isText = row.mimeType.startsWith('text/') || row.mimeType.includes('json');
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mimeType,
    size: row.size,
    sha256: row.sha256,
    assetUrl: `/api/files/${row.id}`,
    content: isText && row.size < 256 * 1024 ? fs.readFileSync(fullPath, 'utf8') : null,
  };
}

export async function extractImages(input: Record<string, unknown>) {
  const text = String(input.text || input.content || input.markdown || '');
  const urls: string[] = [];
  const regex = /!\[[^\]]*\]\(([^)]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    urls.push(m[1]);
  }
  return { images: urls };
}

export async function viewImage(input: Record<string, unknown>) {
  const url = String(input.url || input.assetUrl || '');
  return { url, status: 'available_via_http', note: '可通过该相对地址直接拉取图片字节。' };
}

// ============== 4. 辅助与说明（4 个接口） ==============
export async function suggestIconProperties() {
  return { icons: BUILTIN_ICONS, colors: BUILTIN_COLORS };
}

export async function readSkillGuide(input: Record<string, unknown>) {
  const name = String(input.guide || input.skill || input.name || 'entity-filtering');
  const content = SKILL_GUIDES[name];
  if (!content) {
    return { available: Object.keys(SKILL_GUIDES), note: `未找到指南「${name}」，可查看 available 列表。` };
  }
  return { name, content };
}

export async function searchDocumentation(input: Record<string, unknown>) {
  return docsAdapter.search(String(input.query || ''), Number(input.page) || 1, Number(input.pageSize) || 3);
}

export async function reportMissingFeature(ctx: AuthContext, input: Record<string, unknown>) {
  return feedbackAdapter.submitMissingFeature({
    userId: ctx.userId,
    title: String(input.title || '未命名需求反馈'),
    userGoal: String(input.userGoal || ''),
    tool: typeof input.tool === 'string' ? input.tool : undefined,
    details: typeof input.details === 'string' ? input.details : undefined,
    error: typeof input.error === 'string' ? input.error : undefined,
  });
}

// ============== 5. 自动化规则（7 个接口） ==============
export async function listAutomations(ctx: AuthContext) {
  const rows = await db.select().from(automations).where(eq(automations.workspaceId, ctx.workspaceId)).orderBy(desc(automations.updatedAt));
  const runs = await db.select().from(automationRuns).orderBy(desc(automationRuns.startedAt)).limit(50);
  return { nodes: rows, recentRuns: runs };
}

export async function listAutomationRepositories(ctx: AuthContext) {
  const rows = await db.select().from(repositories).where(eq(repositories.workspaceId, ctx.workspaceId));
  return withDegradedNotice({ nodes: rows }, gitReviewAdapter.name, '当前使用本地仓库清单（未接入外部 Git 平台）。');
}

export async function createAutomation(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const [row] = await db
    .insert(automations)
    .values({
      workspaceId: ctx.workspaceId,
      teamId: input.team ? await resolveTeamId(ctx.workspaceId, input.team) : null,
      name: String(input.name || '新建自动化').trim(),
      description: typeof input.description === 'string' ? input.description : null,
      type: input.type === 'triageAutomation' ? 'triageAutomation' : 'automation',
      enabled: input.enabled === undefined ? true : Boolean(input.enabled),
      agentPrompt: String(input.agentPrompt || ''),
      conditionPrompt: input.conditionPrompt ? String(input.conditionPrompt) : null,
      scopes: Array.isArray(input.scopes) ? input.scopes : [],
      trigger: (input.trigger as Record<string, unknown>) || null,
      triggerTeams: Array.isArray(input.triggerTeams) ? input.triggerTeams.map(String) : [],
      triggerSubTeams: Boolean(input.triggerSubTeams),
      schedule: (input.schedule as Record<string, unknown>) || null,
      releaseTrigger: (input.releaseTrigger as Record<string, unknown>) || null,
      capabilities: (input.capabilities as Record<string, unknown>) || {},
      connectors: Array.isArray(input.connectors) ? input.connectors : [],
      createdById: ctx.userId,
    })
    .returning();
  return row;
}

export async function editAutomation(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.automation || input.id || input.automationId)?.id;
  if (!id) throw new HttpError(400, '缺少自动化 ID');
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  for (const k of ['name', 'description', 'agentPrompt', 'conditionPrompt', 'enabled', 'scopes', 'trigger', 'schedule', 'capabilities', 'connectors']) {
    if (input[k] !== undefined) patch[k] = input[k];
  }
  const [row] = await db.update(automations).set(patch).where(eq(automations.id, id)).returning();
  if (!row) throw new HttpError(404, '自动化规则不存在');
  return row;
}

export async function updateAutomation(ctx: AuthContext, input: Record<string, unknown>) {
  return editAutomation(ctx, input);
}

export async function runAutomation(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.automation || input.id || input.automationId)?.id;
  if (!id) throw new HttpError(400, '缺少自动化 ID');
  const [auto] = await db.select().from(automations).where(eq(automations.id, id)).limit(1);
  if (!auto) throw new HttpError(404, '自动化规则不存在');
  const now = new Date();
  const [run] = await db
    .insert(automationRuns)
    .values({
      automationId: auto.id,
      triggerSource: 'manual',
      status: 'simulated',
      output: `已按局域网极简模式记录模拟运行：规则「${auto.name}」未连接大模型网关执行真实提示词。`,
      startedAt: now,
      finishedAt: now,
    })
    .returning();
  return withDegradedNotice({ run }, 'local-automation-sim', '未连接外部大模型网关，仅记录模拟运行日志。');
}

export async function deleteAutomation(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.automation || input.id || input.automationId)?.id;
  if (!id) throw new HttpError(400, '缺少自动化 ID');
  await db.delete(automations).where(eq(automations.id, id));
  return { ok: true, id };
}

// ============== 6. 代码评审（7 个接口） ==============
export async function listReviewCriteria(ctx: AuthContext) {
  const rows = await db.select().from(reviewCriteria).where(eq(reviewCriteria.workspaceId, ctx.workspaceId)).orderBy(desc(reviewCriteria.updatedAt));
  const findings = await db.select().from(reviewFindings).where(eq(reviewFindings.workspaceId, ctx.workspaceId)).orderBy(desc(reviewFindings.createdAt)).limit(50);
  return withDegradedNotice({ nodes: rows, findings }, gitReviewAdapter.name, '当前使用本地评审配置与模拟发现记录。');
}

export async function saveReviewCriterion(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  if (input.id) {
    const [row] = await db
      .update(reviewCriteria)
      .set({
        name: typeof input.name === 'string' ? input.name : undefined,
        instructions: typeof input.instructions === 'string' ? input.instructions : undefined,
        enabled: input.enabled === undefined ? undefined : Boolean(input.enabled),
        repositoryScope: typeof input.repositoryScope === 'string' ? input.repositoryScope : undefined,
        repositories: Array.isArray(input.repositories) ? input.repositories.map(String) : undefined,
        updatedAt: new Date(),
      })
      .where(eq(reviewCriteria.id, String(input.id)))
      .returning();
    if (!row) throw new HttpError(404, '评审标准不存在');
    return row;
  }
  const [row] = await db
    .insert(reviewCriteria)
    .values({
      workspaceId: ctx.workspaceId,
      name: String(input.name || '未命名标准'),
      instructions: String(input.instructions || ''),
      enabled: input.enabled === undefined ? true : Boolean(input.enabled),
      repositoryScope: String(input.repositoryScope || 'all'),
      repositories: Array.isArray(input.repositories) ? input.repositories.map(String) : [],
    })
    .returning();
  return row;
}

export async function deleteReviewCriterion(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.criterion || input.id)?.id;
  if (!id) throw new HttpError(400, '缺少评审标准 ID');
  await db.delete(reviewCriteria).where(eq(reviewCriteria.id, id));
  return { ok: true, id };
}

export async function getRiskAssessment(ctx: AuthContext) {
  const [row] = await db.select().from(riskAssessmentConfigs).where(eq(riskAssessmentConfigs.workspaceId, ctx.workspaceId)).limit(1);
  return row || { workspaceId: ctx.workspaceId, enabled: false, instructions: '' };
}

export async function updateRiskAssessment(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const existing = await db.select().from(riskAssessmentConfigs).where(eq(riskAssessmentConfigs.workspaceId, ctx.workspaceId)).limit(1);
  if (existing.length > 0) {
    const [row] = await db
      .update(riskAssessmentConfigs)
      .set({
        enabled: input.enabled === undefined ? existing[0].enabled : Boolean(input.enabled),
        instructions: typeof input.instructions === 'string' ? input.instructions : existing[0].instructions,
        updatedAt: new Date(),
      })
      .where(eq(riskAssessmentConfigs.workspaceId, ctx.workspaceId))
      .returning();
    return row;
  }
  const [row] = await db
    .insert(riskAssessmentConfigs)
    .values({
      workspaceId: ctx.workspaceId,
      enabled: Boolean(input.enabled),
      instructions: String(input.instructions || ''),
    })
    .returning();
  return row;
}

export async function rerunPullRequestReview(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const prId = String(input.pullRequest || input.prIdentifier || input.id || 'PR-0');
  const res = await gitReviewAdapter.rerunReview({ prIdentifier: prId });
  return withDegradedNotice(res, gitReviewAdapter.name, res.notice);
}

export async function updatePullRequestReviewFinding(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const findingId = String(input.findingId || input.id || '');
  const rejected = Boolean(input.rejected);
  const [existing] = await db.select().from(reviewFindings).where(eq(reviewFindings.id, findingId)).limit(1).catch(() => [undefined]);
  if (!existing) {
    return withDegradedNotice(
      { findingId, rejected, threadCommentId: input.threadCommentId || null },
      gitReviewAdapter.name,
      '本地尚无该外部 PR 发现记录，已记录驳回意图。'
    );
  }
  const [row] = await db
    .update(reviewFindings)
    .set({ rejected, threadCommentId: typeof input.threadCommentId === 'string' ? input.threadCommentId : existing.threadCommentId, updatedAt: new Date() })
    .where(eq(reviewFindings.id, findingId))
    .returning();
  return row;
}

// ============== 7. 可复用 AI 技能（5 个接口） ==============
export async function listUserSkills(ctx: AuthContext) {
  const rows = await db.select().from(userSkills).where(eq(userSkills.workspaceId, ctx.workspaceId)).orderBy(desc(userSkills.updatedAt));
  return { nodes: rows };
}

export async function createUserSkill(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const [row] = await db
    .insert(userSkills)
    .values({
      workspaceId: ctx.workspaceId,
      ownerId: ctx.userId,
      teamId: input.teamId ? await resolveTeamId(ctx.workspaceId, input.teamId) : null,
      title: String(input.title || '未命名技能').trim(),
      body: String(input.body || ''),
    })
    .returning();
  return row;
}

export async function updateUserSkill(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.skill || input.id || input.skillId)?.id;
  if (!id) throw new HttpError(400, '缺少技能 ID');
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (typeof input.title === 'string') patch.title = input.title.trim();
  if (typeof input.body === 'string') patch.body = input.body;
  const [row] = await db.update(userSkills).set(patch).where(eq(userSkills.id, id)).returning();
  if (!row) throw new HttpError(404, '技能不存在');
  return row;
}

export async function deleteUserSkill(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.skill || input.id || input.skillId)?.id;
  if (!id) throw new HttpError(400, '缺少技能 ID');
  await db.delete(userSkills).where(eq(userSkills.id, id));
  return { ok: true, id };
}

export async function listEligibleTeamsForSkillSharing(ctx: AuthContext) {
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  if (accessibleTeamIds !== null && accessibleTeamIds.size === 0) return { nodes: [] };
  const rows = await db.select().from(teams).where(and(eq(teams.workspaceId, ctx.workspaceId), isNull(teams.archivedAt)));
  const visible = accessibleTeamIds === null ? rows : rows.filter((t) => accessibleTeamIds.has(t.id));
  return { nodes: visible.map((t) => ({ id: t.id, key: t.key, name: t.name })) };
}

// ============== 8. 历史数据迁移引擎（无损幂等 + 成员/状态/关联/序号续接） ==============
export interface MigrationBundle {
  sourceSystem?: string;
  users?: Array<Record<string, unknown>>;
  teams?: Array<Record<string, unknown>>;
  labels?: Array<Record<string, unknown>>;
  projects?: Array<Record<string, unknown>>;
  milestones?: Array<Record<string, unknown>>;
  cycles?: Array<Record<string, unknown>>;
  issues?: Array<Record<string, unknown>>;
  comments?: Array<Record<string, unknown>>;
  documents?: Array<Record<string, unknown>>;
}

export async function previewMigration(ctx: AuthContext, sourceName: string, bundle: MigrationBundle, conflictPolicy: 'newer' | 'source' | 'local' = 'newer') {
  requireAdmin(ctx);
  const counts = {
    users: bundle.users?.length || 0,
    teams: bundle.teams?.length || 0,
    labels: bundle.labels?.length || 0,
    projects: bundle.projects?.length || 0,
    milestones: bundle.milestones?.length || 0,
    cycles: bundle.cycles?.length || 0,
    issues: bundle.issues?.length || 0,
    comments: bundle.comments?.length || 0,
    documents: bundle.documents?.length || 0,
  };
  const [batch] = await db
    .insert(importBatches)
    .values({
      workspaceId: ctx.workspaceId,
      operatorId: ctx.userId,
      sourceName,
      conflictPolicy,
      status: 'previewed',
      report: { counts, warnings: [] },
      payload: bundle as unknown as Record<string, unknown>,
    })
    .returning();
  return batch;
}

const STATE_TYPE_COLORS: Record<string, string> = {
  triage: '#f59e0b',
  backlog: '#94a3b8',
  unstarted: '#64748b',
  started: '#3b82f6',
  completed: '#10b981',
  canceled: '#ef4444',
};

const STATE_TYPE_POS: Record<string, number> = {
  triage: 0,
  backlog: 1,
  unstarted: 2,
  started: 3,
  completed: 4,
  canceled: 5,
};

export async function runMigrationBatch(ctx: AuthContext, batchId: string) {
  requireAdmin(ctx);
  const [batch] = await db.select().from(importBatches).where(eq(importBatches.id, batchId)).limit(1);
  if (!batch) throw new HttpError(404, '找不到迁移批次');
  const bundle = batch.payload as unknown as MigrationBundle;
  const sourceSystem = bundle.sourceSystem || 'linear';

  await db.update(importBatches).set({ status: 'importing', updatedAt: new Date() }).where(eq(importBatches.id, batchId));

  const stats: Record<string, { created: number; updated: number; skipped: number }> = {
    users: { created: 0, updated: 0, skipped: 0 },
    teams: { created: 0, updated: 0, skipped: 0 },
    labels: { created: 0, updated: 0, skipped: 0 },
    projects: { created: 0, updated: 0, skipped: 0 },
    milestones: { created: 0, updated: 0, skipped: 0 },
    cycles: { created: 0, updated: 0, skipped: 0 },
    issues: { created: 0, updated: 0, skipped: 0 },
    comments: { created: 0, updated: 0, skipped: 0 },
    documents: { created: 0, updated: 0, skipped: 0 },
  };
  const externalLinksToKeep: string[] = [];

  try {
    await db.transaction(async (tx) => {
      const getMap = async (entityType: string, extId: string) => {
        const [m] = await tx
          .select()
          .from(externalIdMaps)
          .where(and(eq(externalIdMaps.sourceSystem, sourceSystem), eq(externalIdMaps.entityType, entityType), eq(externalIdMaps.externalId, extId)))
          .limit(1);
        return m;
      };
      const putMap = async (entityType: string, extId: string, localId: string, ident?: string, updatedAt?: string) => {
        await tx
          .insert(externalIdMaps)
          .values({
            sourceSystem,
            entityType,
            externalId: extId,
            localId,
            originalIdentifier: ident || null,
            sourceUpdatedAt: updatedAt ? new Date(updatedAt) : null,
            importBatchId: batchId,
          })
          .onConflictDoUpdate({
            target: [externalIdMaps.sourceSystem, externalIdMaps.entityType, externalIdMaps.externalId],
            set: { localId, sourceUpdatedAt: updatedAt ? new Date(updatedAt) : null, importBatchId: batchId },
          });
      };

      const shouldUpdate = (existingUpdated: Date | null, incomingUpdated?: string) => {
        if (batch.conflictPolicy === 'source') return true;
        if (batch.conflictPolicy === 'local') return false;
        if (!incomingUpdated || !existingUpdated) return false;
        return new Date(incomingUpdated).getTime() > existingUpdated.getTime();
      };

      const ensureUser = async (u: Record<string, unknown>) => {
        const extId = String(u.id || u.email || u.name);
        const mapped = await getMap('User', extId);
        if (mapped) {
          stats.users.skipped++;
          return mapped.localId;
        }
        const email = String(u.email || `${extId.slice(0, 8)}@local.lan`).trim().toLowerCase();
        const [existingEmail] = await tx.select().from(users).where(eq(users.email, email)).limit(1);
        if (existingEmail) {
          await putMap('User', extId, existingEmail.id, email);
          stats.users.skipped++;
          return existingEmail.id;
        }
        const defaultPass = process.env.IMPORTED_USER_DEFAULT_PASSWORD || crypto.randomBytes(12).toString('base64url');
        const [created] = await tx
          .insert(users)
          .values({
            workspaceId: ctx.workspaceId,
            email,
            name: String(u.name || email),
            displayName: String(u.name || email),
            passwordHash: hashPassword(defaultPass),
            role: String(u.role || 'member'),
            active: u.active === undefined ? true : Boolean(u.active),
            isBot: Boolean(u.isBot),
          })
          .returning();
        await putMap('User', extId, created.id, email);
        stats.users.created++;
        return created.id;
      };

      // 0. 成员
      for (const u of bundle.users || []) {
        await ensureUser(u);
      }

      // 1. 团队
      for (const t of bundle.teams || []) {
        const extId = String(t.id || t.key);
        const mapped = await getMap('Team', extId);
        if (mapped) {
          if (shouldUpdate(mapped.sourceUpdatedAt, t.updatedAt as string | undefined)) {
            await tx.update(teams).set({ name: String(t.name), description: (t.description as string) || null }).where(eq(teams.id, mapped.localId));
            stats.teams.updated++;
          } else stats.teams.skipped++;
          continue;
        }
        const key = String(t.key || 'IMP').toUpperCase().slice(0, 7);
        const [existingKey] = await tx.select().from(teams).where(and(eq(teams.workspaceId, ctx.workspaceId), eq(teams.key, key))).limit(1);
        if (existingKey) {
          await putMap('Team', extId, existingKey.id, key, t.updatedAt as string | undefined);
          stats.teams.skipped++;
          continue;
        }
        const [created] = await tx
          .insert(teams)
          .values({
            workspaceId: ctx.workspaceId,
            name: String(t.name || key),
            key,
            description: (t.description as string) || null,
            icon: typeof t.icon === 'string' ? t.icon : 'users',
            timezone: typeof t.timezone === 'string' ? t.timezone : 'Asia/Shanghai',
            isPrivate: Boolean(t.private),
          })
          .returning();
        await tx.insert(teamMembers).values({ teamId: created.id, userId: ctx.userId, role: 'owner' }).onConflictDoNothing();
        await tx.insert(workflowStates).values([
          { teamId: created.id, name: '待分诊', type: 'triage', color: '#f59e0b', position: 0 },
          { teamId: created.id, name: 'Backlog', type: 'backlog', color: '#94a3b8', position: 1 },
          { teamId: created.id, name: '待做', type: 'unstarted', color: '#64748b', position: 2, isDefault: true },
          { teamId: created.id, name: '进行中', type: 'started', color: '#3b82f6', position: 3 },
          { teamId: created.id, name: '已完成', type: 'completed', color: '#10b981', position: 4 },
          { teamId: created.id, name: '已取消', type: 'canceled', color: '#ef4444', position: 5 },
        ]);
        await putMap('Team', extId, created.id, key, t.updatedAt as string | undefined);
        stats.teams.created++;
      }

      // 确保团队工作流状态精确匹配源端名称（如“待测试”“测试通过”“正在做”）
      const ensureState = async (teamId: string, stateName: string, stateType: string) => {
        const [exact] = await tx
          .select()
          .from(workflowStates)
          .where(and(eq(workflowStates.teamId, teamId), eq(workflowStates.name, stateName)))
          .limit(1);
        if (exact) return exact.id;
        const color =
          stateName === '待测试' ? '#8b5cf6' : stateName === '测试通过' ? '#14b8a6' : STATE_TYPE_COLORS[stateType] || '#64748b';
        const posBase = STATE_TYPE_POS[stateType] ?? 3;
        const [created] = await tx
          .insert(workflowStates)
          .values({
            teamId,
            name: stateName,
            type: stateType,
            color,
            position: posBase + 0.1,
            isDefault: false,
          })
          .returning();
        return created.id;
      };

      // 2. 标签
      for (const l of bundle.labels || []) {
        const extId = String(l.id || `${l.scope || 'issue'}:${l.name}`);
        const mapped = await getMap('Label', extId);
        if (mapped) {
          stats.labels.skipped++;
          continue;
        }
        const teamMap = l.teamId ? await getMap('Team', String(l.teamId)) : null;
        const [created] = await tx
          .insert(labels)
          .values({
            workspaceId: ctx.workspaceId,
            scope: String(l.scope || 'issue'),
            teamId: teamMap?.localId || null,
            name: String(l.name),
            color: String(l.color || '#6366f1'),
            description: (l.description as string) || null,
          })
          .returning();
        await putMap('Label', extId, created.id, undefined, l.updatedAt as string | undefined);
        stats.labels.created++;
      }

      // 3. 项目（含完整正文、负责人、主团队、关联团队与日期）
      for (const p of bundle.projects || []) {
        const extId = String(p.id || p.slug || p.name);
        const mapped = await getMap('Project', extId);
        const leadMap = p.leadId ? await getMap('User', String(p.leadId)) : null;
        const leadTeamMap = p.leadTeamId ? await getMap('Team', String(p.leadTeamId)) : null;
        if (mapped) {
          if (shouldUpdate(mapped.sourceUpdatedAt, p.updatedAt as string | undefined)) {
            await tx
              .update(projects)
              .set({
                name: String(p.name),
                description: (p.description as string) || null,
                content: (p.content as string) || null,
                state: String(p.state || 'planned'),
                health: String(p.health || 'onTrack'),
                priority: typeof p.priority === 'number' ? p.priority : 0,
                leadId: leadMap?.localId || null,
                leadTeamId: leadTeamMap?.localId || null,
                startDate: (p.startDate as string) || null,
                targetDate: (p.targetDate as string) || null,
              })
              .where(eq(projects.id, mapped.localId));
            stats.projects.updated++;
          } else stats.projects.skipped++;
          continue;
        }
        const slug = String(p.slug || `imp-${extId.slice(0, 8)}`).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
        const [created] = await tx
          .insert(projects)
          .values({
            workspaceId: ctx.workspaceId,
            name: String(p.name),
            slug: `${slug}-${Math.random().toString(36).slice(2, 5)}`,
            description: (p.description as string) || null,
            content: (p.content as string) || null,
            color: String(p.color || '#3b82f6'),
            state: String(p.state || 'planned'),
            health: String(p.health || 'onTrack'),
            priority: typeof p.priority === 'number' ? p.priority : 0,
            leadId: leadMap?.localId || null,
            leadTeamId: leadTeamMap?.localId || null,
            startDate: (p.startDate as string) || null,
            targetDate: (p.targetDate as string) || null,
            createdAt: p.createdAt ? new Date(String(p.createdAt)) : new Date(),
            updatedAt: p.updatedAt ? new Date(String(p.updatedAt)) : new Date(),
          })
          .returning();
        const tIds = Array.isArray(p.teamIds) ? (p.teamIds as string[]) : p.leadTeamId ? [String(p.leadTeamId)] : [];
        for (const tid of tIds) {
          const tm = await getMap('Team', String(tid));
          if (tm) await tx.insert(projectTeams).values({ projectId: created.id, teamId: tm.localId }).onConflictDoNothing();
        }
        await putMap('Project', extId, created.id, created.slug, p.updatedAt as string | undefined);
        stats.projects.created++;
      }

      // 4. 里程碑
      for (const ms of bundle.milestones || []) {
        const extId = String(ms.id);
        if (await getMap('Milestone', extId)) {
          stats.milestones.skipped++;
          continue;
        }
        const pmap = ms.projectId ? await getMap('Project', String(ms.projectId)) : null;
        if (!pmap) {
          stats.milestones.skipped++;
          continue;
        }
        const [created] = await tx
          .insert(projectMilestones)
          .values({
            projectId: pmap.localId,
            name: String(ms.name),
            description: (ms.description as string) || null,
            targetDate: (ms.targetDate as string) || null,
          })
          .returning();
        await putMap('Milestone', extId, created.id);
        stats.milestones.created++;
      }

      // 5. 周期
      for (const c of bundle.cycles || []) {
        const extId = String(c.id);
        if (await getMap('Cycle', extId)) {
          stats.cycles.skipped++;
          continue;
        }
        const tmap = c.teamId ? await getMap('Team', String(c.teamId)) : null;
        if (!tmap) {
          stats.cycles.skipped++;
          continue;
        }
        const [created] = await tx
          .insert(cycles)
          .values({
            teamId: tmap.localId,
            number: Number(c.number || 1),
            name: (c.name as string) || null,
            startsAt: c.startsAt ? new Date(String(c.startsAt)) : new Date(),
            endsAt: c.endsAt ? new Date(String(c.endsAt)) : new Date(Date.now() + 14 * 86400000),
          })
          .returning();
        await putMap('Cycle', extId, created.id);
        stats.cycles.created++;
      }

      // 6. 工单（保留真实状态名、成员、里程碑、附件链接、原时间与父子关系）
      const pendingParents: Array<{ localId: string; parentExtId: string }> = [];
      for (const iss of bundle.issues || []) {
        const extId = String(iss.id || iss.identifier);
        const descText = String(iss.description || '');
        const extMatches = descText.match(/https?:\/\/uploads\.linear\.app\/[^\s)]+/gi);
        if (extMatches) externalLinksToKeep.push(...extMatches);

        const mapped = await getMap('Issue', extId);
        if (mapped) {
          if (shouldUpdate(mapped.sourceUpdatedAt, iss.updatedAt as string | undefined)) {
            await tx.update(issues).set({ title: String(iss.title), description: descText || null, updatedAt: new Date() }).where(eq(issues.id, mapped.localId));
            await putMap('Issue', extId, mapped.localId, String(iss.identifier || ''), iss.updatedAt as string | undefined);
            stats.issues.updated++;
          } else stats.issues.skipped++;
          continue;
        }

        const tmap = iss.teamId ? await getMap('Team', String(iss.teamId)) : null;
        const [fallbackTeam] = tmap
          ? [{ id: tmap.localId }]
          : await tx.select({ id: teams.id }).from(teams).where(eq(teams.workspaceId, ctx.workspaceId)).limit(1);
        if (!fallbackTeam) {
          stats.issues.skipped++;
          continue;
        }
        const [teamRow] = await tx.select().from(teams).where(eq(teams.id, fallbackTeam.id)).limit(1);
        const identStr = String(iss.identifier || '');
        const numMatch = identStr.match(/-(\d+)$/);
        const origNum = typeof iss.number === 'number' ? iss.number : numMatch ? Number(numMatch[1]) : null;
        let finalNum: number;
        let finalIdent: string;
        if (origNum && identStr) {
          finalNum = origNum;
          finalIdent = identStr;
        } else {
          const alloc = await allocateIssueIdentifier(tx, teamRow.id);
          finalNum = alloc.number;
          finalIdent = alloc.identifier;
        }

        const pmap = iss.projectId ? await getMap('Project', String(iss.projectId)) : null;
        const msMap = iss.milestoneId ? await getMap('Milestone', String(iss.milestoneId)) : null;
        const cmap = iss.cycleId ? await getMap('Cycle', String(iss.cycleId)) : null;
        const assigneeMap = iss.assigneeId ? await getMap('User', String(iss.assigneeId)) : null;
        const creatorMap = iss.creatorId ? await getMap('User', String(iss.creatorId)) : null;
        const stateType = String(iss.stateType || 'unstarted');
        const stateName = String(iss.stateName || (stateType === 'completed' ? '已完成' : stateType === 'started' ? '进行中' : '待做'));
        const stateId = await ensureState(teamRow.id, stateName, stateType);
        const linksArr = Array.isArray(iss.links) ? (iss.links as Array<{ title?: string; url: string }>) : [];
        for (const lk of linksArr) {
          if (lk?.url && lk.url.includes('uploads.linear.app')) externalLinksToKeep.push(lk.url);
        }

        const [created] = await tx
          .insert(issues)
          .values({
            workspaceId: ctx.workspaceId,
            teamId: teamRow.id,
            number: finalNum,
            identifier: finalIdent,
            title: String(iss.title || finalIdent),
            description: descText || null,
            stateId,
            priority: typeof iss.priority === 'number' ? iss.priority : 0,
            estimate: typeof iss.estimate === 'number' ? iss.estimate : null,
            dueDate: typeof iss.dueDate === 'string' ? iss.dueDate : null,
            projectId: pmap?.localId || null,
            milestoneId: msMap?.localId || null,
            cycleId: cmap?.localId || null,
            assigneeId: assigneeMap?.localId || null,
            creatorId: creatorMap?.localId || ctx.userId,
            links: linksArr,
            archivedAt: iss.archivedAt ? new Date(String(iss.archivedAt)) : null,
            trashedAt: iss.trashedAt ? new Date(String(iss.trashedAt)) : null,
            createdAt: iss.createdAt ? new Date(String(iss.createdAt)) : new Date(),
            updatedAt: iss.updatedAt ? new Date(String(iss.updatedAt)) : new Date(),
          })
          .returning();

        for (const lk of linksArr) {
          if (!lk?.url) continue;
          await tx.insert(attachments).values({
            entityType: 'Issue',
            entityId: created.id,
            url: lk.url,
            title: lk.title || lk.url,
          });
        }

        if (Array.isArray(iss.labelIds)) {
          for (const lid of iss.labelIds) {
            const lmap = await getMap('Label', String(lid));
            if (lmap) {
              await tx.insert(entityLabels).values({ labelId: lmap.localId, entityType: 'issue', entityId: created.id }).onConflictDoNothing();
            }
          }
        }
        if (iss.parentId) pendingParents.push({ localId: created.id, parentExtId: String(iss.parentId) });
        await putMap('Issue', extId, created.id, finalIdent, iss.updatedAt as string | undefined);
        stats.issues.created++;
      }

      for (const pp of pendingParents) {
        const pm = await getMap('Issue', pp.parentExtId);
        if (pm) {
          await tx.update(issues).set({ parentId: pm.localId }).where(eq(issues.id, pp.localId));
        }
      }

      // 7. 评论（保留原作者与原时间戳）
      for (const cm of bundle.comments || []) {
        const extId = String(cm.id);
        if (await getMap('Comment', extId)) {
          stats.comments.skipped++;
          continue;
        }
        const imap = cm.issueId ? await getMap('Issue', String(cm.issueId)) : null;
        if (!imap) {
          stats.comments.skipped++;
          continue;
        }
        const amap = cm.authorId ? await getMap('User', String(cm.authorId)) : null;
        const [created] = await tx
          .insert(comments)
          .values({
            entityType: 'Issue',
            entityId: imap.localId,
            authorId: amap?.localId || ctx.userId,
            body: String(cm.body || ''),
            resolved: Boolean(cm.resolved),
            createdAt: cm.createdAt ? new Date(String(cm.createdAt)) : new Date(),
            updatedAt: cm.createdAt ? new Date(String(cm.createdAt)) : new Date(),
          })
          .returning();
        await putMap('Comment', extId, created.id);
        stats.comments.created++;
      }

      // 8. 文档（保留所属项目与原作者）
      for (const doc of bundle.documents || []) {
        const extId = String(doc.id);
        if (await getMap('Document', extId)) {
          stats.documents.skipped++;
          continue;
        }
        const omap = doc.ownerId ? await getMap('User', String(doc.ownerId)) : null;
        let parentType = String(doc.parentType || 'workspace');
        let parentId: string | null = null;
        if (parentType === 'project' && doc.parentId) {
          const pm = await getMap('Project', String(doc.parentId));
          if (pm) parentId = pm.localId;
        } else if (parentType === 'team' && doc.parentId) {
          const tm = await getMap('Team', String(doc.parentId));
          if (tm) parentId = tm.localId;
        }
        const [created] = await tx
          .insert(documents)
          .values({
            workspaceId: ctx.workspaceId,
            title: String(doc.title || '未命名文档'),
            content: String(doc.content || ''),
            ownerId: omap?.localId || ctx.userId,
            parentType,
            parentId,
            createdAt: doc.createdAt ? new Date(String(doc.createdAt)) : new Date(),
            updatedAt: doc.updatedAt ? new Date(String(doc.updatedAt)) : new Date(),
          })
          .returning();
        await putMap('Document', extId, created.id);
        stats.documents.created++;
      }

      // 9. 强制校准每个团队的原子工单序号 = max(number) + 1
      await tx.execute(sql`
        UPDATE teams t
        SET next_issue_number = COALESCE(
          (SELECT MAX(i.number) + 1 FROM issues i WHERE i.team_id = t.id),
          t.next_issue_number
        )
        WHERE t.workspace_id = ${ctx.workspaceId}
      `);
    });

    const [done] = await db
      .update(importBatches)
      .set({
        status: 'completed',
        report: { stats, externalAttachmentLinks: [...new Set(externalLinksToKeep)], finishedAt: new Date().toISOString() },
        updatedAt: new Date(),
      })
      .where(eq(importBatches.id, batchId))
      .returning();
    return done;
  } catch (err) {
    await db
      .update(importBatches)
      .set({
        status: 'failed',
        report: { stats, error: (err as Error).message },
        updatedAt: new Date(),
      })
      .where(eq(importBatches.id, batchId));
    throw err;
  }
}

export async function listImportBatches(ctx: AuthContext) {
  requireAdmin(ctx);
  return db.select().from(importBatches).where(eq(importBatches.workspaceId, ctx.workspaceId)).orderBy(desc(importBatches.createdAt));
}

export async function listFeedbackReports(ctx: AuthContext) {
  requireAdmin(ctx);
  return db.select().from(localFeedbackReports).where(eq(localFeedbackReports.workspaceId, ctx.workspaceId)).orderBy(desc(localFeedbackReports.createdAt));
}
