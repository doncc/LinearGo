/**
 * 项目规划、标签体系、文档、模板、视图与主页资源服务（M3 74 个 MCP 工具 + Web REST 共用）
 * 通过 scope / targetType 参数化统一实现三套标签(21)、三套模板(10)、两套视图(8)与两套主页资源(8)，避免复制粘贴。
 */
import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull } from 'drizzle-orm';
import { applySelection, matchFilter, unwrapRef, withDegradedNotice, type ArchiveMode } from '@lineargo/domain';
import { db } from '../db/index.js';
import {
  projects,
  projectTeams,
  projectMembers,
  projectMilestones,
  projectUpdates,
  issues,
  labels,
  entityLabels,
  documents,
  documentShares,
  templates,
  customViews,
  homeResources,
  activityLogs,
  users,
  teams,
} from '../db/schema.js';
import { LocalChatChannelAdapter } from '../adapters/localAdapters.js';
import { HttpError, emitEntityChanged, recordActivity, requireWrite, type AuthContext } from './context.js';
import { sanitizeUser } from './authService.js';
import { loadCommentsByEntityMap } from './coreService.js';
import {
  buildActivityResponse,
  filterSortAndPaginateTimeline,
  formatActivityLogDescription,
  normalizeActivityPagination,
  normalizeActivityTargets,
  parseActivityDateRange,
  parseActivityInclude,
  type TimelineEntry,
} from './activityHelper.js';
import { resolveDocumentId, resolveLabelIds, resolveProjectId, resolveTeamId, resolveUserId } from './resolver.js';
import {
  applyProjectTeamMutations,
  buildProjectSortComparator,
  computeReplaceTeamDiff,
  normalizeProjectViewFilter,
  parseProjectTeamMutations,
  resolveNextLeadTeamId,
} from './projectRelationHelper.js';
import {
  assertDocumentAccess,
  assertProjectAccess,
  assertTeamAccess,
  canAccessDocument,
  canAccessTeam,
  canAccessUser,
  getAccessibleProjectIds,
  getAccessibleTeamIds,
  getAccessibleUserIds,
  isWorkspaceAdmin,
} from './accessHelper.js';

const chatAdapter = new LocalChatChannelAdapter();

function toSlug(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return s || `proj-${Date.now().toString(36)}`;
}

// ============== 1. 项目与里程碑（12 个接口） ==============
export async function hydrateProjects(rows: Array<typeof projects.$inferSelect>) {
  if (rows.length === 0) return [];
  const pids = rows.map((r) => r.id);
  const allUsers = await db.select().from(users);
  const umap = new Map(allUsers.map((u) => [u.id, sanitizeUser(u)]));
  const allTeams = await db.select().from(teams);
  const tmap = new Map(allTeams.map((t) => [t.id, { id: t.id, key: t.key, name: t.name, color: t.color }]));
  const ptRows = await db.select().from(projectTeams).where(inArray(projectTeams.projectId, pids));
  const pmRows = await db.select().from(projectMembers).where(inArray(projectMembers.projectId, pids));
  const msRows = await db.select().from(projectMilestones).where(inArray(projectMilestones.projectId, pids)).orderBy(asc(projectMilestones.sortOrder));
  const lbRows = await db
    .select({ link: entityLabels, label: labels })
    .from(entityLabels)
    .innerJoin(labels, eq(entityLabels.labelId, labels.id))
    .where(and(eq(entityLabels.entityType, 'project'), inArray(entityLabels.entityId, pids)));
  const issueRows = await db
    .select({ id: issues.id, projectId: issues.projectId, stateId: issues.stateId })
    .from(issues)
    .where(and(inArray(issues.projectId, pids), isNull(issues.trashedAt)));

  const teamsByP = new Map<string, Array<Record<string, unknown>>>();
  for (const pt of ptRows) {
    const arr = teamsByP.get(pt.projectId) || [];
    const t = tmap.get(pt.teamId);
    if (t) arr.push(t);
    teamsByP.set(pt.projectId, arr);
  }
  const membersByP = new Map<string, Array<Record<string, unknown>>>();
  for (const pm of pmRows) {
    const arr = membersByP.get(pm.projectId) || [];
    const u = umap.get(pm.userId);
    if (u) arr.push({ ...u, projectRole: pm.role });
    membersByP.set(pm.projectId, arr);
  }
  const msByP = new Map<string, typeof msRows>();
  for (const ms of msRows) {
    const arr = msByP.get(ms.projectId) || [];
    arr.push(ms);
    msByP.set(ms.projectId, arr);
  }
  const lbByP = new Map<string, Array<Record<string, unknown>>>();
  for (const r of lbRows) {
    const arr = lbByP.get(r.link.entityId) || [];
    arr.push({ id: r.label.id, name: r.label.name, color: r.label.color, retiredAt: r.label.retiredAt });
    lbByP.set(r.link.entityId, arr);
  }
  const countByP = new Map<string, number>();
  for (const iss of issueRows) {
    if (iss.projectId) countByP.set(iss.projectId, (countByP.get(iss.projectId) || 0) + 1);
  }

  return rows.map((r) => ({
    ...r,
    lead: r.leadId ? umap.get(r.leadId) || null : null,
    leadTeam: r.leadTeamId ? tmap.get(r.leadTeamId) || null : null,
    teams: teamsByP.get(r.id) || [],
    members: membersByP.get(r.id) || [],
    milestones: msByP.get(r.id) || [],
    labels: lbByP.get(r.id) || [],
    issueCount: countByP.get(r.id) || 0,
  }));
}

export async function createProject(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const name = String(input.name || '').trim();
  if (!name) throw new HttpError(400, '项目名称不能为空');
  const slugBase = toSlug(name);
  const slug = `${slugBase}-${Math.random().toString(36).slice(2, 6)}`;
  const leadId = input.lead ? await resolveUserId(ctx.workspaceId, input.lead) : ctx.userId;
  const leadTeamId = input.leadTeam ? await resolveTeamId(ctx.workspaceId, input.leadTeam) : null;
  const teamIds: string[] = [];
  if (Array.isArray(input.teams)) {
    for (const t of input.teams) {
      const tid = await resolveTeamId(ctx.workspaceId, t);
      if (tid) teamIds.push(tid);
    }
  }
  if (leadTeamId && !teamIds.includes(leadTeamId)) teamIds.push(leadTeamId);
  if (!isWorkspaceAdmin(ctx)) {
    if (teamIds.length === 0) {
      throw new HttpError(403, '创建项目时必须至少关联一个自己所属的团队');
    }
    for (const tid of teamIds) {
      await assertTeamAccess(ctx, tid, '无权在该团队下创建项目');
    }
  }
  const labelIds = await resolveLabelIds(ctx.workspaceId, 'project', null, input.labels);

  const created = await db.transaction(async (tx) => {
    const startObj = unwrapRef(input.startDate);
    const targetObj = unwrapRef(input.targetDate);
    const statusObj = unwrapRef(input.status);
    const [row] = await tx
      .insert(projects)
      .values({
        workspaceId: ctx.workspaceId,
        name,
        slug,
        description: typeof input.description === 'string' ? input.description : null,
        content: typeof input.content === 'string' ? input.content : null,
        state: statusObj?.type || statusObj?.name || 'planned',
        priority: typeof input.priority === 'number' ? input.priority : 0,
        icon: typeof input.icon === 'string' ? input.icon : 'target',
        color: typeof input.color === 'string' ? input.color : '#3b82f6',
        leadId,
        leadTeamId,
        startDate: typeof input.startDate === 'string' ? input.startDate : (startObj?.raw as { date?: string })?.date || null,
        targetDate: typeof input.targetDate === 'string' ? input.targetDate : (targetObj?.raw as { date?: string })?.date || null,
        links: Array.isArray(input.links) ? (input.links as Array<{ title?: string; url: string }>) : [],
        deferredMeta: input.initiative ? { initiative: input.initiative } : {},
      })
      .returning();

    if (teamIds.length > 0) {
      await tx.insert(projectTeams).values(teamIds.map((tid) => ({ projectId: row.id, teamId: tid }))).onConflictDoNothing();
    }
    if (Array.isArray(input.members)) {
      for (const m of input.members) {
        try {
          const uid = await resolveUserId(ctx.workspaceId, m);
          if (uid) await tx.insert(projectMembers).values({ projectId: row.id, userId: uid }).onConflictDoNothing();
        } catch {
          /* ignore */
        }
      }
    }
    if (labelIds.length > 0) {
      await tx.insert(entityLabels).values(labelIds.map((lid) => ({ labelId: lid, entityType: 'project', entityId: row.id }))).onConflictDoNothing();
    }
    if (Array.isArray(input.milestones)) {
      for (let i = 0; i < input.milestones.length; i++) {
        const ms = input.milestones[i] as Record<string, unknown>;
        if (!ms?.name) continue;
        await tx.insert(projectMilestones).values({
          projectId: row.id,
          name: String(ms.name),
          description: typeof ms.description === 'string' ? ms.description : null,
          targetDate: typeof ms.targetDate === 'string' ? ms.targetDate : null,
          sortOrder: i,
        });
      }
    }
    if (input.createSlackChannel) {
      const ch = await chatAdapter.createProjectChannel({
        projectId: row.id,
        projectName: row.name,
        requestedChannelName: typeof input.slackChannelName === 'string' ? input.slackChannelName : null,
      });
      await tx.update(projects).set({ slackChannel: ch }).where(eq(projects.id, row.id));
    }

    await recordActivity(tx, {
      entityType: 'Project',
      entityId: row.id,
      actorId: ctx.userId,
      action: 'created',
      channel: ctx.channel,
      changes: { name: row.name },
    });
    return row;
  });

  const [hydrated] = await hydrateProjects([created]);
  return hydrated;
}

export async function listProjects(ctx: AuthContext, input: Record<string, unknown>) {
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  const accessibleProjectIds = await getAccessibleProjectIds(ctx, accessibleTeamIds);
  if (accessibleProjectIds !== null && accessibleProjectIds.size === 0) {
    return { nodes: [], total: 0 };
  }

  // 解析 view 过滤条件（支持 All / Team / ProjectLabel，并拦截非法 UUID）
  const viewFilter = normalizeProjectViewFilter(input.view);
  if (viewFilter.kind === 'empty') {
    return { nodes: [], total: 0 };
  }

  let viewAllowedIds: Set<string> | null = null;
  if (viewFilter.kind === 'team') {
    if (!canAccessTeam(accessibleTeamIds, viewFilter.teamId)) {
      return { nodes: [], total: 0 };
    }
    const [viaJoin, viaLead] = await Promise.all([
      db.select({ projectId: projectTeams.projectId }).from(projectTeams).where(eq(projectTeams.teamId, viewFilter.teamId)),
      db.select({ projectId: projects.id }).from(projects).where(and(eq(projects.workspaceId, ctx.workspaceId), eq(projects.leadTeamId, viewFilter.teamId))),
    ]);
    viewAllowedIds = new Set([...viaJoin.map((r) => r.projectId), ...viaLead.map((r) => r.projectId)]);
    if (viewAllowedIds.size === 0) return { nodes: [], total: 0 };
  } else if (viewFilter.kind === 'label') {
    const labelled = await db
      .select({ projectId: entityLabels.entityId })
      .from(entityLabels)
      .where(and(eq(entityLabels.entityType, 'project'), eq(entityLabels.labelId, viewFilter.labelId)));
    viewAllowedIds = new Set(labelled.map((r) => r.projectId));
    if (viewAllowedIds.size === 0) return { nodes: [], total: 0 };
  }

  // 合并权限集合与视图集合，确保绝不越权
  let finalAllowedIds: Set<string> | null = accessibleProjectIds;
  if (viewAllowedIds !== null) {
    finalAllowedIds =
      accessibleProjectIds === null
        ? viewAllowedIds
        : new Set([...viewAllowedIds].filter((id) => accessibleProjectIds.has(id)));
    if (finalAllowedIds.size === 0) return { nodes: [], total: 0 };
  }

  const archiveMode = (input.archiveMode as ArchiveMode) || 'active';
  const conds = [eq(projects.workspaceId, ctx.workspaceId)];
  if (finalAllowedIds !== null) {
    conds.push(inArray(projects.id, [...finalAllowedIds]));
  }
  if (archiveMode === 'active') conds.push(isNull(projects.archivedAt), isNull(projects.trashedAt));
  else if (archiveMode === 'archived') conds.push(isNotNull(projects.archivedAt), isNull(projects.trashedAt));
  else if (archiveMode === 'trashed') conds.push(isNotNull(projects.trashedAt));

  const rows = await db.select().from(projects).where(and(...conds)).orderBy(desc(projects.updatedAt));
  let items = await hydrateProjects(rows);
  if (input.filter && typeof input.filter === 'object') {
    items = items.filter((p) => matchFilter(p as unknown as Record<string, unknown>, input.filter as Record<string, unknown>));
  }
  const orderBy = typeof input.orderBy === 'string' ? input.orderBy : undefined;
  const orderDirection = typeof input.orderDirection === 'string' ? input.orderDirection : undefined;
  if (orderBy || orderDirection) {
    items = [...items].sort(buildProjectSortComparator(orderBy, orderDirection));
  }
  const total = items.length;
  const skip = typeof input.skip === 'number' ? Math.max(0, input.skip) : 0;
  const limit = typeof input.limit === 'number' ? Math.min(200, Math.max(1, input.limit)) : 50;
  const sliced = items.slice(skip, skip + limit);
  const select = input.select as Record<string, unknown> | undefined;
  return {
    nodes: select ? sliced.map((p) => applySelection(p as unknown as Record<string, unknown>, select)) : sliced,
    total,
  };
}

export async function aggregateProjects(ctx: AuthContext, input: Record<string, unknown>) {
  const { nodes } = await listProjects(ctx, input);
  const byState: Record<string, number> = {};
  const byHealth: Record<string, number> = {};
  for (const p of nodes as Array<Record<string, unknown>>) {
    const s = String(p.state || 'unknown');
    const h = String(p.health || 'unknown');
    byState[s] = (byState[s] || 0) + 1;
    byHealth[h] = (byHealth[h] || 0) + 1;
  }
  return { total: nodes.length, byState, byHealth };
}

export async function updateProject(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const projectId = await resolveProjectId(ctx.workspaceId, input.project || input.id);
  if (!projectId) throw new HttpError(400, '缺少项目标识');
  await assertProjectAccess(ctx, projectId, '无权修改该项目');
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);

  const updated = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(projects).where(eq(projects.id, projectId)).limit(1);
    if (!current) throw new HttpError(404, '项目不存在');

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (typeof input.name === 'string') patch.name = input.name.trim();
    if (typeof input.description === 'string' || input.description === null) patch.description = input.description;
    if (typeof input.content === 'string' || input.content === null) patch.content = input.content;
    if (input.status !== undefined) {
      const s = unwrapRef(input.status);
      patch.state = s?.type || s?.name || String(input.status);
    }
    if (typeof input.state === 'string') patch.state = input.state;
    if (typeof input.health === 'string') patch.health = input.health;
    if (typeof input.priority === 'number') patch.priority = input.priority;
    if (typeof input.color === 'string') patch.color = input.color;
    if (typeof input.icon === 'string') patch.icon = input.icon;
    if (input.lead !== undefined) patch.leadId = input.lead === null ? null : await resolveUserId(ctx.workspaceId, input.lead);
    if (typeof input.startDate === 'string' || input.startDate === null) patch.startDate = input.startDate;
    if (typeof input.targetDate === 'string' || input.targetDate === null) patch.targetDate = input.targetDate;
    if (Array.isArray(input.links)) patch.links = input.links;
    if (input.archived !== undefined) patch.archivedAt = input.archived ? new Date() : null;

    // 同步维护项目关联团队与主导团队（支持官方增量 add/remove 契约与全量数组）
    let teamDiff: ReturnType<typeof computeReplaceTeamDiff> | null = null;
    if (input.teams !== undefined || input.leadTeam !== undefined) {
      const existingTeamRows = await tx
        .select({ teamId: projectTeams.teamId })
        .from(projectTeams)
        .where(eq(projectTeams.projectId, projectId));
      const currentTeamIds = existingTeamRows.map((r) => r.teamId);

      let explicitLeadTeamId: string | null | undefined;
      if (input.leadTeam !== undefined) {
        explicitLeadTeamId = input.leadTeam === null ? null : await resolveTeamId(ctx.workspaceId, input.leadTeam);
        if (explicitLeadTeamId && !canAccessTeam(accessibleTeamIds, explicitLeadTeamId)) {
          throw new HttpError(403, '无权将项目主导团队设为该团队');
        }
      }

      let nextTeamIds = currentTeamIds;
      if (input.teams !== undefined) {
        const mutation = parseProjectTeamMutations(input.teams);
        if (mutation.mode === 'delta') {
          const resolvedSteps: Array<{ op: 'add' | 'remove'; resolvedIds: string[] }> = [];
          for (const step of mutation.ops) {
            const resolvedIds: string[] = [];
            for (const ref of step.refs) {
              const tid = await resolveTeamId(ctx.workspaceId, ref);
              if (!tid) continue;
              if (step.op === 'add' && !canAccessTeam(accessibleTeamIds, tid)) {
                throw new HttpError(403, '无权将项目关联到该团队');
              }
              resolvedIds.push(tid);
            }
            resolvedSteps.push({ op: step.op, resolvedIds });
          }
          nextTeamIds = applyProjectTeamMutations(currentTeamIds, resolvedSteps).afterIds;
        } else {
          const resolvedIds: string[] = [];
          for (const ref of mutation.refs) {
            const tid = await resolveTeamId(ctx.workspaceId, ref);
            if (!tid) continue;
            if (!currentTeamIds.includes(tid) && !canAccessTeam(accessibleTeamIds, tid)) {
              throw new HttpError(403, '无权将项目关联到该团队');
            }
            resolvedIds.push(tid);
          }
          nextTeamIds = resolvedIds;
        }
      }

      const synced = resolveNextLeadTeamId({
        currentLeadTeamId: current.leadTeamId,
        explicitLeadTeamId,
        nextTeamIds,
      });

      if (accessibleTeamIds !== null) {
        if (synced.finalTeamIds.length === 0) {
          throw new HttpError(400, '项目至少需要关联一个所属团队');
        }
        if (!synced.finalTeamIds.some((tid) => accessibleTeamIds.has(tid))) {
          throw new HttpError(403, '项目至少需要保留一个自己所属的团队');
        }
      }

      patch.leadTeamId = synced.leadTeamId;
      teamDiff = computeReplaceTeamDiff(currentTeamIds, synced.finalTeamIds);

      if (teamDiff.removedIds.length > 0) {
        await tx
          .delete(projectTeams)
          .where(and(eq(projectTeams.projectId, projectId), inArray(projectTeams.teamId, teamDiff.removedIds)));
      }
      if (teamDiff.addedIds.length > 0) {
        await tx
          .insert(projectTeams)
          .values(teamDiff.addedIds.map((tid) => ({ projectId, teamId: tid })))
          .onConflictDoNothing();
      }
    }

    const [row] = await tx.update(projects).set(patch).where(eq(projects.id, projectId)).returning();
    if (!row) throw new HttpError(404, '项目不存在');

    if (input.members !== undefined) {
      const nextMemberIds = new Set<string>();
      if (Array.isArray(input.members)) {
        for (const m of input.members) {
          const uid = await resolveUserId(ctx.workspaceId, m);
          if (uid) nextMemberIds.add(uid);
        }
      } else if (input.members !== null) {
        throw new HttpError(400, 'members 参数必须是数组或 null');
      }
      // 对齐契约：项目负责人始终属于项目成员
      if (row.leadId) nextMemberIds.add(row.leadId);
      await tx.delete(projectMembers).where(eq(projectMembers.projectId, projectId));
      if (nextMemberIds.size > 0) {
        await tx
          .insert(projectMembers)
          .values([...nextMemberIds].map((uid) => ({ projectId, userId: uid })))
          .onConflictDoNothing();
      }
    }

    if (input.labels !== undefined) {
      await tx.delete(entityLabels).where(and(eq(entityLabels.entityType, 'project'), eq(entityLabels.entityId, projectId)));
      if (Array.isArray(input.labels) && input.labels.length > 0) {
        const lids = await resolveLabelIds(ctx.workspaceId, 'project', null, input.labels);
        if (lids.length > 0) {
          await tx.insert(entityLabels).values(lids.map((lid) => ({ labelId: lid, entityType: 'project', entityId: projectId }))).onConflictDoNothing();
        }
      }
    }

    const activityChanges: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch)) {
      if (k !== 'updatedAt') activityChanges[k] = v;
    }
    if (teamDiff?.addedIds.length) activityChanges.teamsAdded = teamDiff.addedIds;
    if (teamDiff?.removedIds.length) activityChanges.teamsRemoved = teamDiff.removedIds;
    if (input.members !== undefined) activityChanges.membersUpdated = true;

    await recordActivity(tx, {
      entityType: 'Project',
      entityId: projectId,
      actorId: ctx.userId,
      action: 'updated',
      channel: ctx.channel,
      changes: activityChanges,
    });
    return row;
  });
  const [hydrated] = await hydrateProjects([updated]);
  return hydrated;
}

// 删除项目：进回收站，关联工单仅解除项目归属，留在活跃态
export async function deleteProject(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const projectId = await resolveProjectId(ctx.workspaceId, input.project || input.id);
  if (!projectId) throw new HttpError(400, '缺少项目标识');
  await assertProjectAccess(ctx, projectId, '无权删除该项目');
  return db.transaction(async (tx) => {
    await tx.update(projects).set({ trashedAt: new Date(), updatedAt: new Date() }).where(eq(projects.id, projectId));
    await tx.update(issues).set({ projectId: null, milestoneId: null, updatedAt: new Date() }).where(eq(issues.projectId, projectId));
    await recordActivity(tx, {
      entityType: 'Project',
      entityId: projectId,
      actorId: ctx.userId,
      action: 'trashed',
      channel: ctx.channel,
    });
    return { ok: true, id: projectId };
  });
}

export async function restoreProject(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const projectId = await resolveProjectId(ctx.workspaceId, input.project || input.id);
  if (!projectId) throw new HttpError(400, '缺少项目标识');
  await assertProjectAccess(ctx, projectId, '无权恢复该项目');
  await db.update(projects).set({ trashedAt: null, archivedAt: null, updatedAt: new Date() }).where(eq(projects.id, projectId));
  emitEntityChanged('Project', projectId, 'restored');
  return { ok: true, id: projectId };
}

export async function suggestProjectProperties(ctx: AuthContext, input: Record<string, unknown>) {
  const field = String(input.field || '').toLowerCase();
  const q = String(input.query || '').toLowerCase();
  if (field === 'lead' || field === 'member' || field === 'members') {
    const accessibleUserIds = await getAccessibleUserIds(ctx);
    const us = await db.select().from(users).where(eq(users.workspaceId, ctx.workspaceId));
    return {
      options: us
        .filter((u) => canAccessUser(accessibleUserIds, u.id))
        .map(sanitizeUser)
        .filter((u) => !q || u.name.toLowerCase().includes(q)),
    };
  }
  if (field === 'team' || field === 'teams' || field === 'leadteam') {
    const accessibleTeamIds = await getAccessibleTeamIds(ctx);
    const ts = await db.select().from(teams).where(eq(teams.workspaceId, ctx.workspaceId));
    return {
      options: ts.filter(
        (t) => canAccessTeam(accessibleTeamIds, t.id) && (!q || t.name.toLowerCase().includes(q) || t.key.toLowerCase().includes(q))
      ),
    };
  }
  if (field === 'label' || field === 'labels') {
    const accessibleTeamIds = await getAccessibleTeamIds(ctx);
    const ls = await db.select().from(labels).where(and(eq(labels.workspaceId, ctx.workspaceId), eq(labels.scope, 'project'), isNull(labels.deletedAt)));
    return {
      options: ls.filter(
        (l) => (!l.teamId || canAccessTeam(accessibleTeamIds, l.teamId)) && (!q || l.name.toLowerCase().includes(q))
      ),
    };
  }
  return { options: [] };
}

export async function queryProjectActivity(ctx: AuthContext, input: Record<string, unknown>) {
  const targets = normalizeActivityTargets(
    input,
    'projects',
    ['project', 'projectId', 'id'],
    '缺少项目标识',
    '项目'
  );
  const isBatch = Array.isArray(input.projects) && input.projects.length > 1;
  const dateRange = parseActivityDateRange(input.dateRange);
  const include = parseActivityInclude(input.include, ['history', 'comments', 'updates'] as const);
  const paging = normalizeActivityPagination(input);

  const resolved: Array<{ ref: unknown; projectId: string | null }> = [];
  for (const ref of targets) {
    try {
      const pid = await resolveProjectId(ctx.workspaceId, ref);
      resolved.push({ ref, projectId: pid });
    } catch (err) {
      if (err instanceof HttpError && err.statusCode === 404) {
        resolved.push({ ref, projectId: null });
        continue;
      }
      throw err;
    }
  }

  const accessibleProjectIds = await getAccessibleProjectIds(ctx);
  const candidateIds = [...new Set(resolved.map((r) => r.projectId).filter((id): id is string => Boolean(id)))];
  const projRows =
    candidateIds.length > 0
      ? await db
          .select({ id: projects.id, name: projects.name, slug: projects.slug })
          .from(projects)
          .where(and(eq(projects.workspaceId, ctx.workspaceId), inArray(projects.id, candidateIds)))
      : [];
  const deniedProjIds =
    accessibleProjectIds === null ? new Set<string>() : new Set(projRows.filter((p) => !accessibleProjectIds.has(p.id)).map((p) => p.id));
  if (!isBatch && deniedProjIds.size > 0) {
    throw new HttpError(403, '无权访问该项目活动');
  }
  const projMap = new Map(
    projRows.filter((p) => accessibleProjectIds === null || accessibleProjectIds.has(p.id)).map((p) => [p.id, p])
  );
  const validIds = [...projMap.keys()];

  const allUsers = await db.select().from(users);
  const umap = new Map(allUsers.map((u) => [u.id, sanitizeUser(u)]));

  const logsByProj = new Map<string, Array<typeof activityLogs.$inferSelect>>();
  if (include.has('history') && validIds.length > 0) {
    const logRows = await db
      .select()
      .from(activityLogs)
      .where(and(eq(activityLogs.entityType, 'Project'), inArray(activityLogs.entityId, validIds)))
      .orderBy(desc(activityLogs.createdAt));
    for (const row of logRows) {
      if (row.action === 'comment_added') continue;
      const arr = logsByProj.get(row.entityId) || [];
      arr.push(row);
      logsByProj.set(row.entityId, arr);
    }
  }

  // 当需要进度更新或更新下的评论时，查询已发布且未软删除的进度更新
  const updatesByProj = new Map<string, Array<typeof projectUpdates.$inferSelect>>();
  const updateToProj = new Map<string, string>();
  if ((include.has('updates') || include.has('comments')) && validIds.length > 0) {
    const updRows = await db
      .select()
      .from(projectUpdates)
      .where(and(inArray(projectUpdates.projectId, validIds), eq(projectUpdates.isDraft, false), isNull(projectUpdates.deletedAt)))
      .orderBy(desc(projectUpdates.createdAt));
    for (const u of updRows) {
      const arr = updatesByProj.get(u.projectId) || [];
      arr.push(u);
      updatesByProj.set(u.projectId, arr);
      updateToProj.set(u.id, u.projectId);
    }
  }

  type LoadedComments = Awaited<ReturnType<typeof loadCommentsByEntityMap>> extends Map<string, infer V> ? V : never;
  const projCommentsMap =
    include.has('comments') && validIds.length > 0
      ? await loadCommentsByEntityMap('Project', validIds, umap)
      : new Map<string, LoadedComments>();
  const updateIds = [...updateToProj.keys()];
  const updCommentsMap =
    include.has('comments') && updateIds.length > 0
      ? await loadCommentsByEntityMap('ProjectUpdate', updateIds, umap)
      : new Map<string, LoadedComments>();

  const results = resolved.map((item) => {
    const projInfo = item.projectId ? projMap.get(item.projectId) : undefined;
    if (!projInfo) {
      return { ref: item.ref, found: false };
    }
    const entries: TimelineEntry[] = [];
    if (include.has('history')) {
      for (const r of logsByProj.get(projInfo.id) || []) {
        const iso = new Date(r.createdAt).toISOString();
        const actor = r.actorId ? umap.get(r.actorId) || null : null;
        entries.push({
          id: r.id,
          at: iso,
          type: r.action,
          actor: actor as unknown as Record<string, unknown> | null,
          description: formatActivityLogDescription(`项目「${projInfo.name}」`, r.action, r.changes),
          action: r.action,
          channel: r.channel,
          changes: r.changes,
          entityType: r.entityType,
          entityId: r.entityId,
          actorId: r.actorId,
          createdAt: iso,
        });
      }
    }
    if (include.has('updates')) {
      for (const u of updatesByProj.get(projInfo.id) || []) {
        const iso = new Date(u.createdAt).toISOString();
        const actor = u.authorId ? umap.get(u.authorId) || null : null;
        entries.push({
          id: u.id,
          at: iso,
          type: 'project_update',
          actor: actor as unknown as Record<string, unknown> | null,
          description: `进度更新（health: ${u.health}）：${u.body}`,
          action: 'project_update',
          createdAt: iso,
          update: {
            id: u.id,
            health: u.health,
            body: u.body,
            createdAt: iso,
            updatedAt: new Date(u.updatedAt).toISOString(),
            author: actor,
          },
        });
      }
    }
    if (include.has('comments')) {
      const mergedComments = [
        ...(projCommentsMap.get(projInfo.id) || []),
        ...(updatesByProj.get(projInfo.id) || []).flatMap((u) => updCommentsMap.get(u.id) || []),
      ];
      for (const c of mergedComments) {
        const iso = new Date(c.createdAt).toISOString();
        entries.push({
          id: c.id,
          at: iso,
          type: 'comment',
          actor: c.author as unknown as Record<string, unknown> | null,
          description: c.body,
          action: 'comment',
          entityType: c.entityType,
          entityId: c.entityId,
          actorId: c.authorId,
          createdAt: iso,
          comment: {
            id: c.id,
            parentId: c.parentId,
            body: c.body,
            resolved: c.resolved,
            resolvedAt: c.resolvedAt ? new Date(c.resolvedAt).toISOString() : null,
            createdAt: iso,
            updatedAt: new Date(c.updatedAt).toISOString(),
            author: c.author,
          },
        });
      }
    }
    const { timeline, pagination } = filterSortAndPaginateTimeline(entries, dateRange, paging);
    return {
      project: projInfo,
      pagination,
      timeline,
    };
  });

  return buildActivityResponse(results, 'projectId', isBatch);
}

export async function createProjectSlackChannel(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const projectId = await resolveProjectId(ctx.workspaceId, input.project || input.projectId || input.id);
  if (!projectId) throw new HttpError(400, '缺少项目标识');
  await assertProjectAccess(ctx, projectId, '无权操作该项目');
  const [proj] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!proj) throw new HttpError(404, '项目不存在');
  const ch = await chatAdapter.createProjectChannel({
    projectId,
    projectName: proj.name,
    requestedChannelName: typeof input.slackChannelName === 'string' ? input.slackChannelName : null,
  });
  await db.update(projects).set({ slackChannel: ch, updatedAt: new Date() }).where(eq(projects.id, projectId));
  return withDegradedNotice({ projectId, channel: ch }, chatAdapter.name, ch.notice || '本地模拟频道');
}

export async function createProjectMilestone(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const projectId = await resolveProjectId(ctx.workspaceId, input.project || input.projectId);
  if (!projectId) throw new HttpError(400, '缺少项目标识');
  await assertProjectAccess(ctx, projectId, '无权操作该项目里程碑');
  const [row] = await db
    .insert(projectMilestones)
    .values({
      projectId,
      name: String(input.name || '').trim(),
      description: typeof input.description === 'string' ? input.description : null,
      targetDate: typeof input.targetDate === 'string' ? input.targetDate : null,
    })
    .returning();
  emitEntityChanged('ProjectMilestone', row.id, 'created');
  return row;
}

export async function updateProjectMilestone(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.milestone || input.id)?.id;
  if (!id) throw new HttpError(400, '缺少里程碑 ID');
  const [existing] = await db.select().from(projectMilestones).where(eq(projectMilestones.id, id)).limit(1);
  if (!existing) throw new HttpError(404, '里程碑不存在');
  await assertProjectAccess(ctx, existing.projectId, '无权修改该项目里程碑');
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (typeof input.name === 'string') patch.name = input.name.trim();
  if (typeof input.description === 'string' || input.description === null) patch.description = input.description;
  if (typeof input.targetDate === 'string' || input.targetDate === null) patch.targetDate = input.targetDate;
  const [row] = await db.update(projectMilestones).set(patch).where(eq(projectMilestones.id, id)).returning();
  emitEntityChanged('ProjectMilestone', row.id, 'updated');
  return row;
}

export async function deleteProjectMilestone(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.milestone || input.id)?.id;
  if (!id) throw new HttpError(400, '缺少里程碑 ID');
  const [existing] = await db.select().from(projectMilestones).where(eq(projectMilestones.id, id)).limit(1);
  if (!existing) throw new HttpError(404, '里程碑不存在');
  await assertProjectAccess(ctx, existing.projectId, '无权删除该项目里程碑');
  await db.update(issues).set({ milestoneId: null }).where(eq(issues.milestoneId, id));
  await db.delete(projectMilestones).where(eq(projectMilestones.id, id));
  emitEntityChanged('ProjectMilestone', id, 'deleted');
  return { ok: true, id };
}

// ============== 2. 项目进度更新与私有草稿（7 个接口） ==============
export async function listProjectUpdates(ctx: AuthContext, input: Record<string, unknown>) {
  const accessibleProjectIds = await getAccessibleProjectIds(ctx);
  const projectId = input.project || input.projectId ? await resolveProjectId(ctx.workspaceId, input.project || input.projectId) : null;
  if (projectId) {
    await assertProjectAccess(ctx, projectId, '无权查看该项目进度更新');
  } else if (accessibleProjectIds !== null && accessibleProjectIds.size === 0) {
    return { nodes: [] };
  }
  const conds = [eq(projectUpdates.isDraft, false), isNull(projectUpdates.deletedAt)];
  if (projectId) {
    conds.push(eq(projectUpdates.projectId, projectId));
  } else if (accessibleProjectIds !== null) {
    conds.push(inArray(projectUpdates.projectId, [...accessibleProjectIds]));
  }
  const rows = await db.select().from(projectUpdates).where(and(...conds)).orderBy(desc(projectUpdates.createdAt));
  return { nodes: rows };
}

export async function createProjectUpdate(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const projectId = await resolveProjectId(ctx.workspaceId, input.projectId || input.project);
  if (!projectId) throw new HttpError(400, '缺少项目标识');
  await assertProjectAccess(ctx, projectId, '无权发布该项目进度更新');
  const [row] = await db
    .insert(projectUpdates)
    .values({
      projectId,
      authorId: ctx.userId,
      body: String(input.body || ''),
      health: typeof input.health === 'string' ? input.health : 'onTrack',
      isDiffHidden: Boolean(input.isDiffHidden),
      isDraft: false,
    })
    .returning();
  await db.update(projects).set({ health: row.health, updatedAt: new Date() }).where(eq(projects.id, projectId));
  return row;
}

export async function updateProjectUpdate(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.projectUpdate || input.id || input.projectUpdateId)?.id;
  if (!id) throw new HttpError(400, '缺少进度更新 ID');
  const [existing] = await db.select().from(projectUpdates).where(eq(projectUpdates.id, id)).limit(1);
  if (!existing) throw new HttpError(404, '进度更新不存在');
  await assertProjectAccess(ctx, existing.projectId, '无权修改该项目进度更新');
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (typeof input.body === 'string') patch.body = input.body;
  if (typeof input.health === 'string') patch.health = input.health;
  if (input.isDiffHidden !== undefined) patch.isDiffHidden = Boolean(input.isDiffHidden);
  const [row] = await db.update(projectUpdates).set(patch).where(eq(projectUpdates.id, id)).returning();
  return row;
}

export async function deleteProjectUpdate(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.projectUpdate || input.id || input.projectUpdateId)?.id;
  if (!id) throw new HttpError(400, '缺少进度更新 ID');
  const [existing] = await db.select().from(projectUpdates).where(eq(projectUpdates.id, id)).limit(1);
  if (!existing) throw new HttpError(404, '进度更新不存在');
  await assertProjectAccess(ctx, existing.projectId, '无权删除该项目进度更新');
  await db.update(projectUpdates).set({ deletedAt: new Date() }).where(eq(projectUpdates.id, id));
  return { ok: true, id };
}

export async function getProjectUpdateDraft(ctx: AuthContext, input: Record<string, unknown>) {
  const projectId = await resolveProjectId(ctx.workspaceId, input.projectId || input.project);
  if (!projectId) throw new HttpError(400, '缺少项目标识');
  await assertProjectAccess(ctx, projectId, '无权访问该项目草稿');
  const [draft] = await db
    .select()
    .from(projectUpdates)
    .where(and(eq(projectUpdates.projectId, projectId), eq(projectUpdates.authorId, ctx.userId), eq(projectUpdates.isDraft, true), isNull(projectUpdates.deletedAt)))
    .limit(1);
  return draft || null;
}

export async function upsertProjectUpdateDraft(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const projectId = await resolveProjectId(ctx.workspaceId, input.projectId || input.project);
  if (!projectId) throw new HttpError(400, '缺少项目标识');
  await assertProjectAccess(ctx, projectId, '无权操作该项目草稿');
  const existing = await getProjectUpdateDraft(ctx, { projectId });
  if (existing) {
    const [row] = await db
      .update(projectUpdates)
      .set({
        body: typeof input.body === 'string' ? input.body : existing.body,
        health: typeof input.health === 'string' ? input.health : existing.health,
        isDiffHidden: input.isDiffHidden === undefined ? existing.isDiffHidden : Boolean(input.isDiffHidden),
        updatedAt: new Date(),
      })
      .where(eq(projectUpdates.id, existing.id))
      .returning();
    return row;
  }
  const [row] = await db
    .insert(projectUpdates)
    .values({
      projectId,
      authorId: ctx.userId,
      body: String(input.body || ''),
      health: typeof input.health === 'string' ? input.health : 'onTrack',
      isDiffHidden: Boolean(input.isDiffHidden),
      isDraft: true,
    })
    .returning();
  return row;
}

export async function deleteProjectUpdateDraft(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const projectId = await resolveProjectId(ctx.workspaceId, input.projectId || input.project);
  if (!projectId) throw new HttpError(400, '缺少项目标识');
  await assertProjectAccess(ctx, projectId, '无权操作该项目草稿');
  await db
    .delete(projectUpdates)
    .where(and(eq(projectUpdates.projectId, projectId), eq(projectUpdates.authorId, ctx.userId), eq(projectUpdates.isDraft, true)));
  return { ok: true, projectId };
}

// ============== 3. 统一三套标签体系（21 个接口） ==============
type LabelScope = 'issue' | 'project' | 'initiative';

export async function listLabelsByScope(ctx: AuthContext, scope: LabelScope, input?: Record<string, unknown>) {
  const includeRetired = Boolean(input?.includeRetired);
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  const conds = [eq(labels.workspaceId, ctx.workspaceId), eq(labels.scope, scope), isNull(labels.deletedAt)];
  if (!includeRetired) conds.push(isNull(labels.retiredAt));
  const rows = await db.select().from(labels).where(and(...conds)).orderBy(asc(labels.name));
  const visible = accessibleTeamIds === null ? rows : rows.filter((l) => !l.teamId || accessibleTeamIds.has(l.teamId));
  return { nodes: visible };
}

export async function createLabelByScope(ctx: AuthContext, scope: LabelScope, input: Record<string, unknown>) {
  requireWrite(ctx);
  const name = String(input.name || '').trim();
  if (!name) throw new HttpError(400, '标签名称不能为空');
  const teamId = input.team ? await resolveTeamId(ctx.workspaceId, input.team) : null;
  if (teamId) await assertTeamAccess(ctx, teamId, '无权在该团队创建标签');
  const parentId = input.parent ? unwrapRef(input.parent)?.id || null : null;
  const [row] = await db
    .insert(labels)
    .values({
      workspaceId: ctx.workspaceId,
      scope,
      teamId,
      parentId,
      name,
      color: typeof input.color === 'string' ? input.color : '#6366f1',
      description: typeof input.description === 'string' ? input.description : null,
      isGroup: Boolean(input.isGroup),
      groupType: typeof input.groupType === 'string' ? input.groupType : null,
    })
    .returning();
  return row;
}

export async function updateLabelByScope(ctx: AuthContext, scope: LabelScope, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.label || input.id || input.labelId)?.id;
  if (!id) throw new HttpError(400, '缺少标签 ID');
  const [existing] = await db.select().from(labels).where(and(eq(labels.id, id), eq(labels.scope, scope))).limit(1);
  if (!existing) throw new HttpError(404, '标签不存在');
  if (existing.teamId) await assertTeamAccess(ctx, existing.teamId, '无权修改该团队标签');
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (typeof input.name === 'string') patch.name = input.name.trim();
  if (typeof input.color === 'string') patch.color = input.color;
  if (typeof input.description === 'string' || input.description === null) patch.description = input.description;
  if (input.isGroup !== undefined) patch.isGroup = Boolean(input.isGroup);
  const [row] = await db.update(labels).set(patch).where(and(eq(labels.id, id), eq(labels.scope, scope))).returning();
  return row;
}

export async function mergeLabelsByScope(ctx: AuthContext, scope: LabelScope, input: Record<string, unknown>) {
  requireWrite(ctx);
  const sourceId = unwrapRef(input.sourceLabel || input.source || input.fromLabel || input.from)?.id;
  const targetId = unwrapRef(input.targetLabel || input.target || input.toLabel || input.to)?.id;
  if (!sourceId || !targetId || sourceId === targetId) throw new HttpError(400, '请指定不同的源标签和目标标签');
  const [srcLabel] = await db.select().from(labels).where(and(eq(labels.id, sourceId), eq(labels.scope, scope))).limit(1);
  const [dstLabel] = await db.select().from(labels).where(and(eq(labels.id, targetId), eq(labels.scope, scope))).limit(1);
  if (srcLabel?.teamId) await assertTeamAccess(ctx, srcLabel.teamId, '无权操作该团队标签');
  if (dstLabel?.teamId) await assertTeamAccess(ctx, dstLabel.teamId, '无权操作该团队标签');
  return db.transaction(async (tx) => {
    const links = await tx.select().from(entityLabels).where(eq(entityLabels.labelId, sourceId));
    for (const l of links) {
      await tx
        .insert(entityLabels)
        .values({ labelId: targetId, entityType: l.entityType, entityId: l.entityId })
        .onConflictDoNothing();
    }
    await tx.delete(entityLabels).where(eq(entityLabels.labelId, sourceId));
    await tx
      .update(labels)
      .set({ mergedIntoId: targetId, deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(labels.id, sourceId), eq(labels.scope, scope)));
    return { ok: true, sourceId, targetId, migratedLinks: links.length };
  });
}

export async function retireLabelByScope(ctx: AuthContext, scope: LabelScope, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.label || input.id || input.labelId)?.id;
  if (!id) throw new HttpError(400, '缺少标签 ID');
  const [existing] = await db.select().from(labels).where(and(eq(labels.id, id), eq(labels.scope, scope))).limit(1);
  if (!existing) throw new HttpError(404, '标签不存在');
  if (existing.teamId) await assertTeamAccess(ctx, existing.teamId, '无权停用该团队标签');
  const now = new Date();
  // 停用标签保留历史绑定；若是分组，同步停用子标签
  await db.update(labels).set({ retiredAt: now, updatedAt: now }).where(and(eq(labels.id, id), eq(labels.scope, scope)));
  await db.update(labels).set({ retiredAt: now, updatedAt: now }).where(and(eq(labels.parentId, id), eq(labels.scope, scope)));
  return { ok: true, id, retiredAt: now };
}

export async function restoreLabelByScope(ctx: AuthContext, scope: LabelScope, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.label || input.id || input.labelId)?.id;
  if (!id) throw new HttpError(400, '缺少标签 ID');
  const [existing] = await db.select().from(labels).where(and(eq(labels.id, id), eq(labels.scope, scope))).limit(1);
  if (!existing) throw new HttpError(404, '标签不存在');
  if (existing.teamId) await assertTeamAccess(ctx, existing.teamId, '无权恢复该团队标签');
  await db.update(labels).set({ retiredAt: null, deletedAt: null, updatedAt: new Date() }).where(and(eq(labels.id, id), eq(labels.scope, scope)));
  await db.update(labels).set({ retiredAt: null, updatedAt: new Date() }).where(and(eq(labels.parentId, id), eq(labels.scope, scope)));
  return { ok: true, id };
}

export async function deleteLabelByScope(ctx: AuthContext, scope: LabelScope, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.label || input.id || input.labelId)?.id;
  if (!id) throw new HttpError(400, '缺少标签 ID');
  const [existing] = await db.select().from(labels).where(and(eq(labels.id, id), eq(labels.scope, scope))).limit(1);
  if (!existing) throw new HttpError(404, '标签不存在');
  if (existing.teamId) await assertTeamAccess(ctx, existing.teamId, '无权删除该团队标签');
  await db.delete(labels).where(and(eq(labels.id, id), eq(labels.scope, scope)));
  return { ok: true, id };
}

// ============== 4. 文档管理（8 个接口） ==============
export async function listDocuments(ctx: AuthContext, input: Record<string, unknown>) {
  const includeTrashed = input.archiveMode === 'trashed' || Boolean(input.includeTrashed);
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  const accessibleProjectIds = await getAccessibleProjectIds(ctx, accessibleTeamIds);
  const rows = await db
    .select()
    .from(documents)
    .where(includeTrashed ? eq(documents.workspaceId, ctx.workspaceId) : and(eq(documents.workspaceId, ctx.workspaceId), isNull(documents.trashedAt)))
    .orderBy(desc(documents.pinned), desc(documents.updatedAt));
  // 叠加个人私有/共享规则与严格团队/项目归属隔离
  const shares = await db.select().from(documentShares).where(eq(documentShares.userId, ctx.userId));
  const sharedDocIds = new Set(shares.map((s) => s.documentId));
  const visible = rows.filter((d) =>
    canAccessDocument(ctx, d, accessibleTeamIds, accessibleProjectIds, sharedDocIds, d.id)
  );
  return { nodes: visible };
}

// 文档存在性与团队/项目/私有共享访问权限统一由 accessHelper.assertDocumentAccess 负责

export async function createDocument(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const title = String(input.title || '未命名文档').trim();
  let parentType = 'workspace';
  let parentId: string | null = null;
  if (input.parent && typeof input.parent === 'object') {
    const p = input.parent as Record<string, unknown>;
    if (p.type === 'Team' && p.teamId) {
      parentType = 'team';
      parentId = String(p.teamId);
    } else if (p.type === 'Project' && p.projectId) {
      parentType = 'project';
      parentId = String(p.projectId);
    } else if (p.id) {
      parentType = String(p.type || 'workspace').toLowerCase();
      parentId = String(p.id);
    }
  }
  if (parentType === 'team' && parentId) await assertTeamAccess(ctx, parentId, '无权在该团队创建文档');
  if (parentType === 'project' && parentId) await assertProjectAccess(ctx, parentId, '无权在该项目创建文档');
  const [row] = await db
    .insert(documents)
    .values({
      workspaceId: ctx.workspaceId,
      title,
      content: typeof input.content === 'string' ? input.content : '',
      icon: typeof input.icon === 'string' ? input.icon : 'file-text',
      ownerId: ctx.userId,
      parentType,
      parentId,
      parentDocumentId: input.parentDocument ? unwrapRef(input.parentDocument)?.id || null : null,
      personal: Boolean(input.personal),
    })
    .returning();
  return row;
}

export async function updateDocument(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = await resolveDocumentId(input.document || input.id || input.documentId);
  if (!id) throw new HttpError(400, '缺少文档 ID');
  await assertDocumentAccess(ctx, id);
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (typeof input.title === 'string') patch.title = input.title.trim();
  if (typeof input.content === 'string') patch.content = input.content;
  if (typeof input.icon === 'string') patch.icon = input.icon;
  if (input.pinned !== undefined) patch.pinned = Boolean(input.pinned);
  const [row] = await db.update(documents).set(patch).where(eq(documents.id, id)).returning();
  if (!row) throw new HttpError(404, '文档不存在');
  return row;
}

export async function deleteDocument(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = await resolveDocumentId(input.document || input.id || input.documentId);
  if (!id) throw new HttpError(400, '缺少文档 ID');
  await assertDocumentAccess(ctx, id);
  await db.update(documents).set({ trashedAt: new Date(), updatedAt: new Date() }).where(eq(documents.id, id));
  return { ok: true, id };
}

export async function restoreDocument(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = await resolveDocumentId(input.document || input.id || input.documentId);
  if (!id) throw new HttpError(400, '缺少文档 ID');
  await assertDocumentAccess(ctx, id);
  await db.update(documents).set({ trashedAt: null, updatedAt: new Date() }).where(eq(documents.id, id));
  return { ok: true, id };
}

export async function pinDocument(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = await resolveDocumentId(input.document || input.id || input.documentId);
  if (!id) throw new HttpError(400, '缺少文档 ID');
  await assertDocumentAccess(ctx, id);
  const pinned = input.pinned === undefined ? true : Boolean(input.pinned);
  const [row] = await db.update(documents).set({ pinned, updatedAt: new Date() }).where(eq(documents.id, id)).returning();
  return row;
}

export async function shareDocument(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = await resolveDocumentId(input.document || input.id || input.documentId);
  if (!id) throw new HttpError(400, '缺少文档 ID');
  await assertDocumentAccess(ctx, id);
  if (input.removeAllUsers) {
    await db.delete(documentShares).where(eq(documentShares.documentId, id));
    return { ok: true, documentId: id, cleared: true };
  }
  const addUsers = Array.isArray(input.users || input.addUsers) ? ((input.users || input.addUsers) as unknown[]) : [];
  for (const u of addUsers) {
    const uid = await resolveUserId(ctx.workspaceId, u);
    if (uid) {
      await db
        .insert(documentShares)
        .values({ documentId: id, userId: uid, permission: 'edit' })
        .onConflictDoUpdate({ target: [documentShares.documentId, documentShares.userId], set: { permission: 'edit' } });
    }
  }
  const remUsers = Array.isArray(input.removeUsers) ? (input.removeUsers as unknown[]) : [];
  for (const u of remUsers) {
    const uid = await resolveUserId(ctx.workspaceId, u);
    if (uid) await db.delete(documentShares).where(and(eq(documentShares.documentId, id), eq(documentShares.userId, uid)));
  }
  const current = await db.select().from(documentShares).where(eq(documentShares.documentId, id));
  return { ok: true, documentId: id, shares: current };
}

export async function suggestDocumentProperties(ctx: AuthContext, input: Record<string, unknown>) {
  const q = String(input.query || '').toLowerCase();
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  const accessibleProjectIds = await getAccessibleProjectIds(ctx, accessibleTeamIds);
  const projs = await db.select().from(projects).where(eq(projects.workspaceId, ctx.workspaceId));
  const ts = await db.select().from(teams).where(eq(teams.workspaceId, ctx.workspaceId));
  return {
    projects: projs.filter(
      (p) => (accessibleProjectIds === null || accessibleProjectIds.has(p.id)) && (!q || p.name.toLowerCase().includes(q))
    ),
    teams: ts.filter((t) => canAccessTeam(accessibleTeamIds, t.id) && (!q || t.name.toLowerCase().includes(q))),
  };
}

// ============== 5. 统一三套模板（10 个接口） ==============
type TemplateScope = 'issue' | 'project' | 'document';

export async function listTemplatesByScope(ctx: AuthContext, scope: TemplateScope) {
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  const accessibleProjectIds = await getAccessibleProjectIds(ctx, accessibleTeamIds);
  const rows = await db
    .select()
    .from(templates)
    .where(and(eq(templates.workspaceId, ctx.workspaceId), eq(templates.scope, scope)))
    .orderBy(desc(templates.updatedAt));
  const visible = rows.filter((t) => {
    if (t.teamId && !canAccessTeam(accessibleTeamIds, t.teamId)) return false;
    if (t.projectId && accessibleProjectIds !== null && !accessibleProjectIds.has(t.projectId)) return false;
    return true;
  });
  return { nodes: visible };
}

export async function createTemplateByScope(ctx: AuthContext, scope: TemplateScope, input: Record<string, unknown>) {
  requireWrite(ctx);
  const name = String(input.name || '').trim();
  if (!name) throw new HttpError(400, '模板名称不能为空');
  const teamId = input.team ? await resolveTeamId(ctx.workspaceId, input.team) : null;
  if (teamId) await assertTeamAccess(ctx, teamId, '无权在该团队创建模板');
  const projectId = input.project ? await resolveProjectId(ctx.workspaceId, input.project) : null;
  if (projectId) await assertProjectAccess(ctx, projectId, '无权在该项目创建模板');
  const defaults = { ...input };
  delete defaults.name;
  delete defaults.templateDescription;
  delete defaults.icon;
  delete defaults.team;
  delete defaults.project;
  const [row] = await db
    .insert(templates)
    .values({
      workspaceId: ctx.workspaceId,
      scope,
      teamId,
      projectId,
      name,
      templateDescription: typeof input.templateDescription === 'string' ? input.templateDescription : null,
      icon: typeof input.icon === 'string' ? input.icon : null,
      defaults,
      createdById: ctx.userId,
    })
    .returning();
  return row;
}

export async function updateTemplateByScope(ctx: AuthContext, scope: TemplateScope, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.template || input.id || input.templateId)?.id;
  if (!id) throw new HttpError(400, '缺少模板 ID');
  const [existing] = await db.select().from(templates).where(and(eq(templates.id, id), eq(templates.scope, scope))).limit(1);
  if (!existing) throw new HttpError(404, '模板不存在');
  if (existing.teamId) await assertTeamAccess(ctx, existing.teamId, '无权修改该团队模板');
  if (existing.projectId) await assertProjectAccess(ctx, existing.projectId, '无权修改该项目模板');
  const defaults = { ...(existing.defaults || {}), ...input };
  delete defaults.id;
  delete defaults.template;
  delete defaults.name;
  delete defaults.templateDescription;
  delete defaults.icon;
  const [row] = await db
    .update(templates)
    .set({
      name: typeof input.name === 'string' ? input.name.trim() : existing.name,
      templateDescription: typeof input.templateDescription === 'string' ? input.templateDescription : existing.templateDescription,
      icon: typeof input.icon === 'string' ? input.icon : existing.icon,
      defaults,
      updatedAt: new Date(),
    })
    .where(eq(templates.id, id))
    .returning();
  return row;
}

export async function deleteTemplateByScope(ctx: AuthContext, scope: TemplateScope, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.template || input.id || input.templateId)?.id;
  if (!id) throw new HttpError(400, '缺少模板 ID');
  const [existing] = await db.select().from(templates).where(and(eq(templates.id, id), eq(templates.scope, scope))).limit(1);
  if (!existing) throw new HttpError(404, '模板不存在');
  if (existing.teamId) await assertTeamAccess(ctx, existing.teamId, '无权删除该团队模板');
  if (existing.projectId) await assertProjectAccess(ctx, existing.projectId, '无权删除该项目模板');
  await db.delete(templates).where(and(eq(templates.id, id), eq(templates.scope, scope)));
  return { ok: true, id };
}

// ============== 6. 自定义筛选视图（8 个接口） ==============
export async function listCustomViewsByType(ctx: AuthContext, targetType: 'issue' | 'project') {
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  const rows = await db
    .select()
    .from(customViews)
    .where(and(eq(customViews.workspaceId, ctx.workspaceId), eq(customViews.targetType, targetType)))
    .orderBy(desc(customViews.updatedAt));
  const visible = rows.filter((v) => {
    if (isWorkspaceAdmin(ctx)) return true;
    if (v.parentType === 'team') return canAccessTeam(accessibleTeamIds, v.parentId);
    if (v.parentType === 'user') return v.parentId === ctx.userId || v.createdById === ctx.userId;
    return true;
  });
  return { nodes: visible };
}

export async function createCustomViewByType(ctx: AuthContext, targetType: 'issue' | 'project', input: Record<string, unknown>) {
  requireWrite(ctx);
  const name = String(input.name || '').trim();
  if (!name) throw new HttpError(400, '视图名称不能为空');
  let parentType = 'workspace';
  let parentId: string | null = ctx.workspaceId;
  if (input.parent && typeof input.parent === 'object') {
    const p = input.parent as Record<string, unknown>;
    if (p.type === 'Team' && p.teamId) {
      parentType = 'team';
      parentId = String(p.teamId);
    } else if (p.type === 'User' && p.userId) {
      parentType = 'user';
      parentId = String(p.userId);
    }
  }
  if (parentType === 'team') await assertTeamAccess(ctx, parentId, '无权在该团队创建视图');
  const [row] = await db
    .insert(customViews)
    .values({
      workspaceId: ctx.workspaceId,
      targetType,
      parentType,
      parentId,
      name,
      description: typeof input.description === 'string' ? input.description : null,
      icon: typeof input.icon === 'string' ? input.icon : null,
      filter: (input.filter as Record<string, unknown>) || {},
      displayOptions: (input.displayOptions as Record<string, unknown>) || {},
      createdById: ctx.userId,
    })
    .returning();
  return row;
}

export async function updateCustomViewByType(ctx: AuthContext, targetType: 'issue' | 'project', input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.view || input.id || input.viewId)?.id;
  if (!id) throw new HttpError(400, '缺少视图 ID');
  const [existing] = await db.select().from(customViews).where(and(eq(customViews.id, id), eq(customViews.targetType, targetType))).limit(1);
  if (!existing) throw new HttpError(404, '视图不存在');
  if (existing.parentType === 'team') await assertTeamAccess(ctx, existing.parentId, '无权修改该团队视图');
  if (!isWorkspaceAdmin(ctx) && existing.parentType === 'user' && existing.parentId !== ctx.userId && existing.createdById !== ctx.userId) {
    throw new HttpError(403, '无权修改他人视图');
  }
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (typeof input.name === 'string') patch.name = input.name.trim();
  if (typeof input.description === 'string' || input.description === null) patch.description = input.description;
  if (input.filter && typeof input.filter === 'object') patch.filter = input.filter;
  if (input.displayOptions && typeof input.displayOptions === 'object') patch.displayOptions = input.displayOptions;
  const [row] = await db.update(customViews).set(patch).where(and(eq(customViews.id, id), eq(customViews.targetType, targetType))).returning();
  return row;
}

export async function deleteCustomViewByType(ctx: AuthContext, targetType: 'issue' | 'project', input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.view || input.id || input.viewId)?.id;
  if (!id) throw new HttpError(400, '缺少视图 ID');
  const [existing] = await db.select().from(customViews).where(and(eq(customViews.id, id), eq(customViews.targetType, targetType))).limit(1);
  if (!existing) throw new HttpError(404, '视图不存在');
  if (existing.parentType === 'team') await assertTeamAccess(ctx, existing.parentId, '无权删除该团队视图');
  if (!isWorkspaceAdmin(ctx) && existing.parentType === 'user' && existing.parentId !== ctx.userId && existing.createdById !== ctx.userId) {
    throw new HttpError(403, '无权删除他人视图');
  }
  await db.delete(customViews).where(and(eq(customViews.id, id), eq(customViews.targetType, targetType)));
  return { ok: true, id };
}

// ============== 7. 团队与工作区主页资源（8 个接口） ==============
export async function listResourcesByScope(ctx: AuthContext, scope: 'team' | 'workspace', input: Record<string, unknown>) {
  const scopeId = scope === 'team' ? await resolveTeamId(ctx.workspaceId, input.team || input.teamId) : ctx.workspaceId;
  if (!scopeId) throw new HttpError(400, '缺少团队标识');
  if (scope === 'team') await assertTeamAccess(ctx, scopeId, '无权查看该团队主页资源');
  const rows = await db
    .select()
    .from(homeResources)
    .where(and(eq(homeResources.scope, scope), eq(homeResources.scopeId, scopeId)))
    .orderBy(asc(homeResources.sortOrder));
  return { nodes: rows };
}

export async function createResourceByScope(ctx: AuthContext, scope: 'team' | 'workspace', input: Record<string, unknown>) {
  requireWrite(ctx);
  const scopeId = scope === 'team' ? await resolveTeamId(ctx.workspaceId, input.team || input.teamId) : ctx.workspaceId;
  if (!scopeId) throw new HttpError(400, '缺少团队标识');
  if (scope === 'team') await assertTeamAccess(ctx, scopeId, '无权在该团队添加主页资源');
  const res = (input.resource || input) as Record<string, unknown>;
  const type = String(res.type || 'link');
  const [row] = await db
    .insert(homeResources)
    .values({
      workspaceId: ctx.workspaceId,
      scope,
      scopeId,
      type,
      name: String(res.name || res.title || '资源项'),
      url: typeof res.url === 'string' ? res.url : null,
      documentId: res.document ? unwrapRef(res.document)?.id || null : null,
      parentFolderId: res.folder ? unwrapRef(res.folder)?.id || null : null,
      isKeyDocument: Boolean(res.isKeyDocument),
    })
    .returning();
  return row;
}

export async function updateResourceByScope(ctx: AuthContext, scope: 'team' | 'workspace', input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.resource || input.id || input.resourceId)?.id;
  if (!id) throw new HttpError(400, '缺少资源 ID');
  const [existing] = await db.select().from(homeResources).where(and(eq(homeResources.id, id), eq(homeResources.scope, scope))).limit(1);
  if (!existing) throw new HttpError(404, '资源项不存在');
  if (scope === 'team') await assertTeamAccess(ctx, existing.scopeId, '无权修改该团队主页资源');
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (typeof input.name === 'string' || typeof input.title === 'string') patch.name = String(input.name || input.title);
  if (typeof input.url === 'string') patch.url = input.url;
  if (typeof input.sortOrder === 'number') patch.sortOrder = input.sortOrder;
  if (input.isKeyDocument !== undefined) patch.isKeyDocument = Boolean(input.isKeyDocument);
  const [row] = await db.update(homeResources).set(patch).where(and(eq(homeResources.id, id), eq(homeResources.scope, scope))).returning();
  return row;
}

export async function deleteResourceByScope(ctx: AuthContext, scope: 'team' | 'workspace', input: Record<string, unknown>) {
  requireWrite(ctx);
  const ids = Array.isArray(input.ids)
    ? input.ids.map(String)
    : Array.isArray(input.resources)
    ? input.resources.map((r) => unwrapRef(r)?.id).filter(Boolean) as string[]
    : [unwrapRef(input.resource || input.id)?.id].filter(Boolean) as string[];
  if (ids.length === 0) throw new HttpError(400, '缺少要移除的资源 ID');
  if (scope === 'team') {
    const existingRows = await db
      .select({ scopeId: homeResources.scopeId })
      .from(homeResources)
      .where(and(eq(homeResources.scope, scope), inArray(homeResources.id, ids)));
    for (const r of existingRows) {
      await assertTeamAccess(ctx, r.scopeId, '无权删除该团队主页资源');
    }
  }
  await db.delete(homeResources).where(and(eq(homeResources.scope, scope), inArray(homeResources.id, ids)));
  return { ok: true, deletedIds: ids };
}

// 辅助：检查引用是否匹配（防止 ESLint 警告）
export { ilike };
