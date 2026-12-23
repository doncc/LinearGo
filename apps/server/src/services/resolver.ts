/**
 * 统一引用解析器（Resolver Pattern）
 * 将 Linear MCP 中各种引用对象（{ id } / { key } / { name } / { email } / { type } / 旧编号别名）
 * 统一解析成数据库真实实体 ID。
 */
import { and, eq, ilike, isNull } from 'drizzle-orm';
import { unwrapRef } from '@lineargo/domain';
import { db } from '../db/index.js';
import {
  teams,
  users,
  workflowStates,
  issues,
  issueIdentifierAliases,
  projects,
  projectMilestones,
  cycles,
  labels,
  documents,
} from '../db/schema.js';
import { HttpError } from './context.js';

export async function resolveTeamId(workspaceId: string, raw: unknown): Promise<string | null> {
  const ref = unwrapRef(raw);
  if (!ref) return null;
  if (ref.id) {
    const [row] = await db.select({ id: teams.id }).from(teams).where(eq(teams.id, ref.id)).limit(1);
    if (!row) throw new HttpError(404, `找不到团队 ID: ${ref.id}`);
    return row.id;
  }
  const key = (ref.key || ref.identifier || '').toUpperCase();
  if (key) {
    const [byKey] = await db
      .select({ id: teams.id })
      .from(teams)
      .where(and(eq(teams.workspaceId, workspaceId), eq(teams.key, key)))
      .limit(1);
    if (byKey) return byKey.id;
  }
  if (ref.name) {
    const [byName] = await db
      .select({ id: teams.id })
      .from(teams)
      .where(and(eq(teams.workspaceId, workspaceId), ilike(teams.name, ref.name)))
      .limit(1);
    if (byName) return byName.id;
  }
  throw new HttpError(404, `无法解析团队引用: ${JSON.stringify(raw)}`);
}

export async function resolveUserId(workspaceId: string, raw: unknown): Promise<string | null> {
  const ref = unwrapRef(raw);
  if (!ref) return null;
  if (ref.id) {
    const [row] = await db.select({ id: users.id }).from(users).where(eq(users.id, ref.id)).limit(1);
    if (row) return row.id;
    throw new HttpError(404, `找不到成员 ID: ${ref.id}`);
  }
  if (ref.email) {
    const [row] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.workspaceId, workspaceId), ilike(users.email, ref.email)))
      .limit(1);
    if (row) return row.id;
  }
  if (ref.name) {
    const [row] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.workspaceId, workspaceId), ilike(users.name, ref.name)))
      .limit(1);
    if (row) return row.id;
  }
  throw new HttpError(404, `无法解析成员引用: ${JSON.stringify(raw)}`);
}

export async function resolveStateId(teamId: string, raw: unknown): Promise<string | null> {
  const ref = unwrapRef(raw);
  if (!ref) return null;
  if (ref.id) {
    const [row] = await db
      .select({ id: workflowStates.id })
      .from(workflowStates)
      .where(eq(workflowStates.id, ref.id))
      .limit(1);
    if (row) return row.id;
  }
  if (ref.type) {
    const [row] = await db
      .select({ id: workflowStates.id })
      .from(workflowStates)
      .where(and(eq(workflowStates.teamId, teamId), eq(workflowStates.type, ref.type)))
      .limit(1);
    if (row) return row.id;
  }
  if (ref.name) {
    const [row] = await db
      .select({ id: workflowStates.id })
      .from(workflowStates)
      .where(and(eq(workflowStates.teamId, teamId), ilike(workflowStates.name, ref.name)))
      .limit(1);
    if (row) return row.id;
  }
  return null;
}

export async function resolveIssueId(raw: unknown): Promise<string | null> {
  const ref = unwrapRef(raw);
  if (!ref) return null;
  if (ref.id) {
    const [row] = await db.select({ id: issues.id }).from(issues).where(eq(issues.id, ref.id)).limit(1);
    if (row) return row.id;
  }
  const ident = (ref.identifier || ref.key || ref.name || '').toUpperCase();
  if (ident) {
    const [direct] = await db.select({ id: issues.id }).from(issues).where(eq(issues.identifier, ident)).limit(1);
    if (direct) return direct.id;
    // 回查工单旧编号别名表（支持跨团队移动与短键改名后历史引用不断链）
    const [alias] = await db
      .select({ issueId: issueIdentifierAliases.issueId })
      .from(issueIdentifierAliases)
      .where(eq(issueIdentifierAliases.oldIdentifier, ident))
      .limit(1);
    if (alias) return alias.issueId;
  }
  throw new HttpError(404, `无法解析工单引用: ${JSON.stringify(raw)}`);
}

export async function resolveProjectId(workspaceId: string, raw: unknown): Promise<string | null> {
  const ref = unwrapRef(raw);
  if (!ref) return null;
  if (ref.id) {
    const [row] = await db.select({ id: projects.id }).from(projects).where(eq(projects.id, ref.id)).limit(1);
    if (row) return row.id;
  }
  if (ref.slug) {
    const [row] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.workspaceId, workspaceId), eq(projects.slug, ref.slug)))
      .limit(1);
    if (row) return row.id;
  }
  if (ref.name) {
    const [row] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.workspaceId, workspaceId), ilike(projects.name, ref.name)))
      .limit(1);
    if (row) return row.id;
  }
  throw new HttpError(404, `无法解析项目引用: ${JSON.stringify(raw)}`);
}

export async function resolveMilestoneId(projectId: string | null, raw: unknown): Promise<string | null> {
  const ref = unwrapRef(raw);
  if (!ref) return null;
  if (ref.id) {
    const [row] = await db
      .select({ id: projectMilestones.id })
      .from(projectMilestones)
      .where(eq(projectMilestones.id, ref.id))
      .limit(1);
    if (row) return row.id;
  }
  if (ref.name && projectId) {
    const [row] = await db
      .select({ id: projectMilestones.id })
      .from(projectMilestones)
      .where(and(eq(projectMilestones.projectId, projectId), ilike(projectMilestones.name, ref.name)))
      .limit(1);
    if (row) return row.id;
  }
  return null;
}

export async function resolveCycleId(teamId: string, raw: unknown): Promise<string | null> {
  const ref = unwrapRef(raw);
  if (!ref) return null;
  if (ref.id) {
    const [row] = await db.select({ id: cycles.id }).from(cycles).where(eq(cycles.id, ref.id)).limit(1);
    if (row) return row.id;
  }
  if (typeof ref.raw === 'object' && ref.raw && 'number' in (ref.raw as Record<string, unknown>)) {
    const num = Number((ref.raw as Record<string, unknown>).number);
    const [row] = await db
      .select({ id: cycles.id })
      .from(cycles)
      .where(and(eq(cycles.teamId, teamId), eq(cycles.number, num)))
      .limit(1);
    if (row) return row.id;
  }
  return null;
}

export async function resolveLabelIds(
  workspaceId: string,
  scope: 'issue' | 'project' | 'initiative',
  teamId: string | null,
  rawList: unknown
): Promise<string[]> {
  if (!Array.isArray(rawList)) return [];
  const ids: string[] = [];
  for (const item of rawList) {
    const ref = unwrapRef(item);
    if (!ref) continue;
    if (ref.id) {
      const [row] = await db
        .select({ id: labels.id })
        .from(labels)
        .where(
          and(
            eq(labels.id, ref.id),
            eq(labels.workspaceId, workspaceId),
            eq(labels.scope, scope),
            isNull(labels.deletedAt)
          )
        )
        .limit(1);
      if (row) {
        ids.push(row.id);
        continue;
      }
    }
    if (ref.name) {
      const [row] = await db
        .select({ id: labels.id })
        .from(labels)
        .where(
          and(
            eq(labels.workspaceId, workspaceId),
            eq(labels.scope, scope),
            ilike(labels.name, ref.name),
            isNull(labels.deletedAt)
          )
        )
        .limit(1);
      if (row && !row.id.startsWith('retired')) {
        ids.push(row.id);
      } else if (!row && teamId !== undefined) {
        // 如果按名字引用未找到，保持宽容跳过或由上层决定
        continue;
      }
    }
  }
  return [...new Set(ids)];
}

export async function resolveDocumentId(raw: unknown): Promise<string | null> {
  const ref = unwrapRef(raw);
  if (!ref) return null;
  if (ref.id) {
    const [row] = await db.select({ id: documents.id }).from(documents).where(eq(documents.id, ref.id)).limit(1);
    if (row) return row.id;
  }
  if (ref.name) {
    const [row] = await db.select({ id: documents.id }).from(documents).where(ilike(documents.title, ref.name)).limit(1);
    if (row) return row.id;
  }
  throw new HttpError(404, `无法解析文档引用: ${JSON.stringify(raw)}`);
}
