/**
 * 严格团队隔离访问控制模块（单一真源）
 * 规则：
 * - 工作区管理员（admin）：可访问本工作区全部团队、成员、项目、工单与关联内容（返回 null 表示不限范围）。
 * - 普通成员（member）与访客（guest）：
 *   - 团队：仅限自己位于 team_members 的团队集合。
 *   - 成员：仅限本人以及同处上述可访问团队的成员（无团队时仅本人可见）。
 *   - 项目：严格按团队归属判定，仅限 project_teams 或 lead_team_id 与可访问团队有交集的项目（无团队孤儿项目仅管理员可见）。
 *   - 工单：仅限所属 teamId 位于可访问团队集合内的工单。
 *   - 文档：在原有个人私有/共享规则基础上叠加团队与项目归属校验。
 */
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.js';
import {
  documents,
  documentShares,
  issues,
  projectMilestones,
  projects,
  projectTeams,
  projectUpdates,
  teamMembers,
  teams,
} from '../db/schema.js';
import { HttpError, type AuthContext } from './context.js';

export function isWorkspaceAdmin(ctx: Pick<AuthContext, 'role'>): boolean {
  return ctx.role === 'admin';
}

// ===== 纯判定函数（无数据库依赖，供单元测试直接覆盖） =====
export function canAccessTeam(accessibleTeamIds: Set<string> | null, teamId: string | null | undefined): boolean {
  if (accessibleTeamIds === null) return true;
  if (!teamId) return false;
  return accessibleTeamIds.has(teamId);
}

export function canAccessUser(accessibleUserIds: Set<string> | null, userId: string | null | undefined): boolean {
  if (accessibleUserIds === null) return true;
  if (!userId) return false;
  return accessibleUserIds.has(userId);
}

export function canAccessProject(
  accessibleTeamIds: Set<string> | null,
  projectTeamIds: string[],
  leadTeamId?: string | null
): boolean {
  if (accessibleTeamIds === null) return true;
  if (leadTeamId && accessibleTeamIds.has(leadTeamId)) return true;
  return projectTeamIds.some((tid) => accessibleTeamIds.has(tid));
}

export function canAccessDocument(
  ctx: Pick<AuthContext, 'userId' | 'role'>,
  doc: {
    ownerId?: string | null;
    personal?: boolean | null;
    parentType?: string | null;
    parentId?: string | null;
  },
  accessibleTeamIds: Set<string> | null,
  accessibleProjectIds: Set<string> | null,
  sharedDocIds: Set<string>,
  docId: string
): boolean {
  if (isWorkspaceAdmin(ctx)) return true;
  if (doc.ownerId === ctx.userId || sharedDocIds.has(docId)) return true;
  if (doc.personal) return false;
  if (doc.parentType === 'team') return canAccessTeam(accessibleTeamIds, doc.parentId);
  if (doc.parentType === 'project') {
    if (accessibleProjectIds === null) return true;
    return Boolean(doc.parentId && accessibleProjectIds.has(doc.parentId));
  }
  if (doc.parentType === 'personal') return false;
  // workspace 级非私有文档保持工作区可见
  return true;
}

// ===== 数据库权限集合查询 =====
export async function getAccessibleTeamIds(ctx: AuthContext): Promise<Set<string> | null> {
  if (isWorkspaceAdmin(ctx)) return null;
  const rows = await db
    .select({ teamId: teamMembers.teamId })
    .from(teamMembers)
    .innerJoin(teams, eq(teamMembers.teamId, teams.id))
    .where(and(eq(teamMembers.userId, ctx.userId), eq(teams.workspaceId, ctx.workspaceId)));
  return new Set(rows.map((r) => r.teamId));
}

export async function getAccessibleUserIds(
  ctx: AuthContext,
  presetTeamIds?: Set<string> | null
): Promise<Set<string> | null> {
  if (isWorkspaceAdmin(ctx)) return null;
  const teamIds = presetTeamIds === undefined ? await getAccessibleTeamIds(ctx) : presetTeamIds;
  const allowed = new Set<string>([ctx.userId]);
  if (!teamIds || teamIds.size === 0) return allowed;
  const rows = await db
    .select({ userId: teamMembers.userId })
    .from(teamMembers)
    .where(inArray(teamMembers.teamId, [...teamIds]));
  for (const r of rows) allowed.add(r.userId);
  return allowed;
}

export async function getAccessibleProjectIds(
  ctx: AuthContext,
  presetTeamIds?: Set<string> | null
): Promise<Set<string> | null> {
  if (isWorkspaceAdmin(ctx)) return null;
  const teamIds = presetTeamIds === undefined ? await getAccessibleTeamIds(ctx) : presetTeamIds;
  if (!teamIds || teamIds.size === 0) return new Set();
  const teamIdList = [...teamIds];

  const [viaJoin, viaLead] = await Promise.all([
    db
      .select({ projectId: projectTeams.projectId })
      .from(projectTeams)
      .innerJoin(projects, eq(projectTeams.projectId, projects.id))
      .where(and(eq(projects.workspaceId, ctx.workspaceId), inArray(projectTeams.teamId, teamIdList))),
    db
      .select({ projectId: projects.id })
      .from(projects)
      .where(and(eq(projects.workspaceId, ctx.workspaceId), inArray(projects.leadTeamId, teamIdList))),
  ]);

  const allowed = new Set<string>();
  for (const r of viaJoin) allowed.add(r.projectId);
  for (const r of viaLead) allowed.add(r.projectId);
  return allowed;
}

// ===== 统一抛错断言（非管理员越权统一 HTTP 403） =====
export async function assertTeamAccess(
  ctx: AuthContext,
  teamId: string | null | undefined,
  message = '无权访问该团队'
): Promise<void> {
  if (isWorkspaceAdmin(ctx)) return;
  const teamIds = await getAccessibleTeamIds(ctx);
  if (!canAccessTeam(teamIds, teamId)) {
    throw new HttpError(403, message);
  }
}

export async function assertProjectAccess(
  ctx: AuthContext,
  projectId: string | null | undefined,
  message = '无权访问该项目'
): Promise<void> {
  if (isWorkspaceAdmin(ctx)) return;
  if (!projectId) throw new HttpError(403, message);
  const teamIds = await getAccessibleTeamIds(ctx);
  if (!teamIds || teamIds.size === 0) throw new HttpError(403, message);

  const [proj] = await db
    .select({ id: projects.id, workspaceId: projects.workspaceId, leadTeamId: projects.leadTeamId })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!proj || proj.workspaceId !== ctx.workspaceId) throw new HttpError(404, '项目不存在');

  const teamRows = await db
    .select({ teamId: projectTeams.teamId })
    .from(projectTeams)
    .where(eq(projectTeams.projectId, projectId));
  if (!canAccessProject(teamIds, teamRows.map((r) => r.teamId), proj.leadTeamId)) {
    throw new HttpError(403, message);
  }
}

export async function assertIssueAccess(
  ctx: AuthContext,
  issueId: string | null | undefined,
  message = '无权访问该工单'
): Promise<{ id: string; teamId: string; projectId: string | null }> {
  if (!issueId) throw new HttpError(404, '工单不存在');
  const [iss] = await db
    .select({ id: issues.id, workspaceId: issues.workspaceId, teamId: issues.teamId, projectId: issues.projectId })
    .from(issues)
    .where(eq(issues.id, issueId))
    .limit(1);
  if (!iss || iss.workspaceId !== ctx.workspaceId) throw new HttpError(404, '工单不存在');
  await assertTeamAccess(ctx, iss.teamId, message);
  return { id: iss.id, teamId: iss.teamId, projectId: iss.projectId };
}

export async function assertDocumentAccess(
  ctx: AuthContext,
  docId: string | null | undefined,
  message = '无权访问该文档'
) {
  if (!docId) throw new HttpError(404, '文档不存在');
  const [doc] = await db.select().from(documents).where(eq(documents.id, docId)).limit(1);
  if (!doc || doc.workspaceId !== ctx.workspaceId) throw new HttpError(404, '文档不存在');
  if (isWorkspaceAdmin(ctx)) return doc;
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  const accessibleProjectIds = await getAccessibleProjectIds(ctx, accessibleTeamIds);
  const shares = await db.select().from(documentShares).where(eq(documentShares.userId, ctx.userId));
  const sharedDocIds = new Set(shares.map((s) => s.documentId));
  if (!canAccessDocument(ctx, doc, accessibleTeamIds, accessibleProjectIds, sharedDocIds, doc.id)) {
    throw new HttpError(403, message);
  }
  return doc;
}

export async function assertEntityAccessForComment(
  ctx: AuthContext,
  entityType: string,
  entityId: string
): Promise<void> {
  if (entityType === 'Issue') {
    await assertIssueAccess(ctx, entityId);
    return;
  }
  if (entityType === 'Project') {
    if (isWorkspaceAdmin(ctx)) return;
    await assertProjectAccess(ctx, entityId);
    return;
  }
  if (entityType === 'ProjectUpdate') {
    const [upd] = await db
      .select({ projectId: projectUpdates.projectId })
      .from(projectUpdates)
      .where(eq(projectUpdates.id, entityId))
      .limit(1);
    if (!upd) throw new HttpError(404, '进度更新不存在');
    await assertProjectAccess(ctx, upd.projectId);
    return;
  }
  if (entityType === 'Document') {
    await assertDocumentAccess(ctx, entityId);
    return;
  }
  if (entityType === 'ProjectMilestone') {
    const [ms] = await db
      .select({ projectId: projectMilestones.projectId })
      .from(projectMilestones)
      .where(eq(projectMilestones.id, entityId))
      .limit(1);
    if (!ms) throw new HttpError(404, '项目里程碑不存在');
    await assertProjectAccess(ctx, ms.projectId);
    return;
  }
  if (entityType === 'Team') {
    await assertTeamAccess(ctx, entityId);
  }
}
