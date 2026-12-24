/**
 * 核心协作领域服务（M2 25 个 MCP 工具 + Web REST 共用）
 * 覆盖：用户身份、团队与成员、工单（原子序号/筛选/批量改/别名/回收站级联）、评论讨论串、周期、分诊值班。
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { applySelection, matchFilter, unwrapRef, unwrapValue, type ArchiveMode } from '@lineargo/domain';
import { db } from '../db/index.js';
import {
  users,
  teams,
  teamMembers,
  workflowStates,
  issues,
  issueIdentifierAliases,
  issueRelations,
  issueSubscribers,
  comments,
  activityLogs,
  entityLabels,
  labels,
  projects,
  projectMilestones,
  cycles,
  triageSchedules,
  attachments,
} from '../db/schema.js';
import { HttpError, pushNotification, recordActivity, requireWrite, type AuthContext } from './context.js';
import { DEFAULT_STATES, sanitizeUser } from './authService.js';
import {
  buildActivityResponse,
  filterSortAndPaginateTimeline,
  formatActivityLogDescription,
  isFieldSelected,
  normalizeActivityPagination,
  normalizeActivityTargets,
  parseActivityDateRange,
  parseActivityInclude,
  type TimelineEntry,
} from './activityHelper.js';
import { filterAndPaginateTeams, filterSortAndPaginateUsers } from './directoryHelper.js';
import {
  assertEntityAccessForComment,
  assertIssueAccess,
  assertProjectAccess,
  assertTeamAccess,
  canAccessTeam,
  canAccessUser,
  getAccessibleProjectIds,
  getAccessibleTeamIds,
  getAccessibleUserIds,
} from './accessHelper.js';
import {
  resolveCycleId,
  resolveIssueId,
  resolveLabelIds,
  resolveMilestoneId,
  resolveProjectId,
  resolveStateId,
  resolveTeamId,
  resolveUserId,
} from './resolver.js';
import {
  computeLabelDiff,
  computeReplaceLabelDiff,
  parseCommentTarget,
  parseLabelMutations,
} from './issueCommentHelper.js';
import { normalizeIssueViewFilter } from './projectRelationHelper.js';
import { buildUserNameMap, planIssueAssignment } from './assignmentHelper.js';

// ============== 1. 用户与当前身份 ==============
export async function getCurrentUser(ctx: AuthContext) {
  const [u] = await db.select().from(users).where(eq(users.id, ctx.userId)).limit(1);
  if (!u) throw new HttpError(404, '当前用户不存在');
  return sanitizeUser(u);
}

export async function listUsers(ctx: AuthContext, input?: Record<string, unknown>) {
  const includeInactive = Boolean(input?.includeInactive);
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  const accessibleUserIds = await getAccessibleUserIds(ctx, accessibleTeamIds);

  const rows = await db
    .select()
    .from(users)
    .where(
      includeInactive
        ? eq(users.workspaceId, ctx.workspaceId)
        : and(eq(users.workspaceId, ctx.workspaceId), eq(users.active, true), isNull(users.deletedAt))
    )
    .orderBy(asc(users.createdAt));

  // 非管理员仅可见本人及同处已分配团队的成员，严禁跨团队探测成员
  const scopedRows = accessibleUserIds === null ? rows : rows.filter((u) => canAccessUser(accessibleUserIds, u.id));

  let memberUserIds: Set<string> | null = null;
  if (input?.team !== undefined && input.team !== null && input.team !== '') {
    const teamId = await resolveTeamId(ctx.workspaceId, input.team);
    if (teamId) {
      await assertTeamAccess(ctx, teamId, '无权查看该团队成员');
      const members = await db
        .select({ userId: teamMembers.userId })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, teamId));
      memberUserIds = new Set(members.map((m) => m.userId));
    } else {
      memberUserIds = new Set();
    }
  }

  return filterSortAndPaginateUsers(scopedRows.map(sanitizeUser), {
    query: input?.query,
    orderBy: input?.orderBy,
    select: input?.select,
    limit: input?.limit,
    skip: input?.skip,
    paginate: Boolean(input?.paginate),
    memberUserIds,
  });
}

// ============== 2. 团队与成员 ==============
export async function listTeams(ctx: AuthContext, input?: Record<string, unknown>) {
  const includeArchived = Boolean(input?.includeArchived || input?.includeRetired);
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  if (accessibleTeamIds !== null && accessibleTeamIds.size === 0) {
    return [];
  }

  const rows = await db
    .select()
    .from(teams)
    .where(
      includeArchived
        ? eq(teams.workspaceId, ctx.workspaceId)
        : and(eq(teams.workspaceId, ctx.workspaceId), isNull(teams.archivedAt))
    )
    .orderBy(asc(teams.createdAt));

  const scopedRows = accessibleTeamIds === null ? rows : rows.filter((t) => canAccessTeam(accessibleTeamIds, t.id));

  let ownerTeamIds: Set<string> | null = null;
  if (Array.isArray(input?.owners)) {
    const ownerUserIds = input.owners
      .map((item) => unwrapRef(item)?.id)
      .filter((id): id is string => Boolean(id));
    if (ownerUserIds.length === 0) {
      ownerTeamIds = new Set();
    } else {
      // 仅匹配活跃、未软删且显式具备团队 owner 角色的成员所属团队（工作区管理员不计入）
      const ownerRows = await db
        .select({ teamId: teamMembers.teamId })
        .from(teamMembers)
        .innerJoin(users, eq(teamMembers.userId, users.id))
        .innerJoin(teams, eq(teamMembers.teamId, teams.id))
        .where(
          and(
            eq(teams.workspaceId, ctx.workspaceId),
            eq(teamMembers.role, 'owner'),
            inArray(teamMembers.userId, ownerUserIds),
            eq(users.active, true),
            isNull(users.deletedAt)
          )
        );
      ownerTeamIds = new Set(ownerRows.map((r) => r.teamId));
    }
  }

  const stateRows = await db.select().from(workflowStates).orderBy(asc(workflowStates.position));
  const statesByTeam = new Map<string, typeof stateRows>();
  for (const s of stateRows) {
    const arr = statesByTeam.get(s.teamId) || [];
    arr.push(s);
    statesByTeam.set(s.teamId, arr);
  }

  const hydrated = scopedRows.map((t) => ({
    ...t,
    private: t.isPrivate,
    states: statesByTeam.get(t.id) || [],
  }));

  return filterAndPaginateTeams(hydrated, {
    query: input?.query,
    select: input?.select,
    limit: input?.limit,
    skip: input?.skip,
    paginate: Boolean(input?.paginate),
    ownerTeamIds,
  });
}

export async function createTeam(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const name = String(input.name || '').trim();
  if (!name) throw new HttpError(400, '团队名称不能为空');
  const rawKey = String(input.key || name.replace(/[^A-Za-z0-9]/g, '').slice(0, 5) || 'TM');
  const key = rawKey.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7) || 'TM';
  const parentTeamId = input.parentTeam ? await resolveTeamId(ctx.workspaceId, input.parentTeam) : null;

  return db.transaction(async (tx) => {
    const [team] = await tx
      .insert(teams)
      .values({
        workspaceId: ctx.workspaceId,
        parentTeamId,
        name,
        key,
        description: typeof input.description === 'string' ? input.description : null,
        icon: typeof input.icon === 'string' ? input.icon : 'users',
        color: typeof input.color === 'string' ? input.color : '#6366f1',
        timezone: typeof input.timezone === 'string' ? input.timezone : 'Asia/Shanghai',
        isPrivate: Boolean(input.private),
        cyclesEnabled: input.cyclesEnabled === undefined ? true : Boolean(input.cyclesEnabled),
        triageEnabled: input.triageEnabled === undefined ? true : Boolean(input.triageEnabled),
      })
      .returning();

    await tx.insert(teamMembers).values({
      teamId: team.id,
      userId: ctx.userId,
      role: 'owner',
    });

    const states = await tx
      .insert(workflowStates)
      .values(DEFAULT_STATES.map((s) => ({ teamId: team.id, ...s })))
      .returning();

    await recordActivity(tx, {
      entityType: 'Team',
      entityId: team.id,
      actorId: ctx.userId,
      action: 'created',
      channel: ctx.channel,
      changes: { name, key },
    });

    return { ...team, private: team.isPrivate, states };
  });
}

export async function updateTeam(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const teamId = await resolveTeamId(ctx.workspaceId, input.team || input.id);
  if (!teamId) throw new HttpError(400, '缺少团队标识');
  await assertTeamAccess(ctx, teamId, '无权修改该团队');

  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(teams).where(eq(teams.id, teamId)).limit(1);
    if (!current) throw new HttpError(404, '团队不存在');

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (typeof input.name === 'string') patch.name = input.name.trim();
    if (typeof input.description === 'string' || input.description === null) patch.description = input.description;
    if (typeof input.color === 'string') patch.color = input.color;
    if (typeof input.icon === 'string') patch.icon = input.icon;
    if (typeof input.timezone === 'string') patch.timezone = input.timezone;
    if (input.private !== undefined) patch.isPrivate = Boolean(input.private);
    if (input.cyclesEnabled !== undefined) patch.cyclesEnabled = Boolean(input.cyclesEnabled);
    if (input.triageEnabled !== undefined) patch.triageEnabled = Boolean(input.triageEnabled);

    // 若修改团队短键，同步更新下属工单编号并保留旧编号别名
    let newKey: string | null = null;
    if (typeof input.key === 'string') {
      const candidate = input.key.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7);
      if (candidate && candidate !== current.key) {
        newKey = candidate;
        patch.key = candidate;
      }
    }

    const [updated] = await tx.update(teams).set(patch).where(eq(teams.id, teamId)).returning();

    if (newKey) {
      const teamIssues = await tx.select().from(issues).where(eq(issues.teamId, teamId));
      for (const iss of teamIssues) {
        const nextIdent = `${newKey}-${iss.number}`;
        if (nextIdent === iss.identifier) continue;
        await tx
          .insert(issueIdentifierAliases)
          .values({ issueId: iss.id, oldIdentifier: iss.identifier, reason: 'team_key_rename' })
          .onConflictDoNothing();
        await tx.update(issues).set({ identifier: nextIdent, updatedAt: new Date() }).where(eq(issues.id, iss.id));
      }
    }

    await recordActivity(tx, {
      entityType: 'Team',
      entityId: teamId,
      actorId: ctx.userId,
      action: 'updated',
      channel: ctx.channel,
      changes: patch,
    });
    return { ...updated, private: updated.isPrivate };
  });
}

export async function listTeamMembers(ctx: AuthContext, input: Record<string, unknown>) {
  const teamId = await resolveTeamId(ctx.workspaceId, input.team || input.teamId || input.id);
  if (!teamId) throw new HttpError(400, '缺少团队标识');
  await assertTeamAccess(ctx, teamId, '无权查看该团队成员');
  const rows = await db
    .select({ member: teamMembers, user: users })
    .from(teamMembers)
    .innerJoin(users, eq(teamMembers.userId, users.id))
    .where(eq(teamMembers.teamId, teamId));
  return rows.map((r) => ({
    teamId: r.member.teamId,
    role: r.member.role,
    joinedAt: r.member.createdAt,
    user: sanitizeUser(r.user),
  }));
}

export async function addTeamMember(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const teamId = await resolveTeamId(ctx.workspaceId, input.team || input.teamId);
  if (teamId) await assertTeamAccess(ctx, teamId, '无权操作该团队成员');
  const userId = await resolveUserId(ctx.workspaceId, input.user || input.userId || input.email);
  if (!teamId || !userId) throw new HttpError(400, '缺少团队或成员参数');
  const role = input.role === 'owner' || input.isOwner === true ? 'owner' : 'member';
  await db
    .insert(teamMembers)
    .values({ teamId, userId, role })
    .onConflictDoUpdate({ target: [teamMembers.teamId, teamMembers.userId], set: { role } });
  return { ok: true, teamId, userId, role };
}

export async function bulkAddTeamMember(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const entries = Array.isArray(input.memberships || input.entries || input.members)
    ? ((input.memberships || input.entries || input.members) as Array<Record<string, unknown>>)
    : [];
  if (entries.length > 50) throw new HttpError(400, '单次最多批量添加 50 对成员关系');
  const results = [];
  for (const e of entries) {
    try {
      results.push(await addTeamMember(ctx, e));
    } catch (err) {
      results.push({ ok: false, error: (err as Error).message, input: e });
    }
  }
  return { count: results.length, results };
}

export async function updateTeamMemberRole(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const teamId = await resolveTeamId(ctx.workspaceId, input.team || input.teamId);
  if (teamId) await assertTeamAccess(ctx, teamId, '无权操作该团队成员');
  const userId = await resolveUserId(ctx.workspaceId, input.user || input.userId || input.email);
  if (!teamId || !userId) throw new HttpError(400, '缺少团队或成员参数');
  const role = input.role === 'owner' || input.isOwner === true ? 'owner' : 'member';
  const [updated] = await db
    .update(teamMembers)
    .set({ role })
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
    .returning();
  if (!updated) throw new HttpError(404, '该成员不在指定团队中');
  return updated;
}

export async function removeTeamMember(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const teamId = await resolveTeamId(ctx.workspaceId, input.team || input.teamId);
  if (teamId) await assertTeamAccess(ctx, teamId, '无权操作该团队成员');
  const userId = await resolveUserId(ctx.workspaceId, input.user || input.userId || input.email);
  if (!teamId || !userId) throw new HttpError(400, '缺少团队或成员参数');
  await db.delete(teamMembers).where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)));
  return { ok: true, teamId, userId };
}

// 按实体类型批量加载未软删除评论（按创建时间正序，附带脱敏作者信息），供工单组装与活动查询复用
export async function loadCommentsByEntityMap(
  entityType: string,
  entityIds: string[],
  userMap?: Map<string, ReturnType<typeof sanitizeUser>>
) {
  const result = new Map<string, Array<typeof comments.$inferSelect & { author: ReturnType<typeof sanitizeUser> | null }>>();
  if (entityIds.length === 0) return result;
  const rows = await db
    .select()
    .from(comments)
    .where(and(eq(comments.entityType, entityType), inArray(comments.entityId, entityIds), isNull(comments.deletedAt)))
    .orderBy(asc(comments.createdAt));
  if (rows.length === 0) return result;
  const umap =
    userMap ||
    new Map((await db.select().from(users)).map((u) => [u.id, sanitizeUser(u)]));
  for (const c of rows) {
    const arr = result.get(c.entityId) || [];
    arr.push({ ...c, author: c.authorId ? umap.get(c.authorId) || null : null });
    result.set(c.entityId, arr);
  }
  return result;
}

// ============== 3. 工单水合（聚合关联对象便于前端与 MCP 一致消费） ==============
export async function hydrateIssues(
  rows: Array<typeof issues.$inferSelect>,
  options?: { includeComments?: boolean }
) {
  if (rows.length === 0) return [];
  const issueIds = rows.map((r) => r.id);
  const allTeams = await db.select().from(teams);
  const allStates = await db.select().from(workflowStates);
  const allUsers = await db.select().from(users);
  const allProjects = await db.select().from(projects);
  const allMilestones = await db.select().from(projectMilestones);
  const allCycles = await db.select().from(cycles);
  const relLabelRows = await db
    .select({ link: entityLabels, label: labels })
    .from(entityLabels)
    .innerJoin(labels, eq(entityLabels.labelId, labels.id))
    .where(and(eq(entityLabels.entityType, 'issue'), inArray(entityLabels.entityId, issueIds)));
  const relRows = await db
    .select()
    .from(issueRelations)
    .where(inArray(issueRelations.sourceIssueId, issueIds));
  const attRows = await db
    .select()
    .from(attachments)
    .where(and(eq(attachments.entityType, 'Issue'), inArray(attachments.entityId, issueIds)));
  const aliasRows = await db
    .select()
    .from(issueIdentifierAliases)
    .where(inArray(issueIdentifierAliases.issueId, issueIds));

  const teamMap = new Map(allTeams.map((x) => [x.id, { id: x.id, key: x.key, name: x.name, color: x.color }]));
  const stateMap = new Map(allStates.map((x) => [x.id, { id: x.id, name: x.name, type: x.type, color: x.color }]));
  const userMap = new Map(allUsers.map((x) => [x.id, sanitizeUser(x)]));
  const projectMap = new Map(allProjects.map((x) => [x.id, { id: x.id, name: x.name, slug: x.slug, color: x.color }]));
  const milestoneMap = new Map(allMilestones.map((x) => [x.id, { id: x.id, name: x.name, targetDate: x.targetDate }]));
  const cycleMap = new Map(allCycles.map((x) => [x.id, { id: x.id, number: x.number, name: x.name, startsAt: x.startsAt, endsAt: x.endsAt }]));

  const labelByIssue = new Map<string, Array<Record<string, unknown>>>();
  for (const r of relLabelRows) {
    const arr = labelByIssue.get(r.link.entityId) || [];
    arr.push({ id: r.label.id, name: r.label.name, color: r.label.color, retiredAt: r.label.retiredAt });
    labelByIssue.set(r.link.entityId, arr);
  }
  const relByIssue = new Map<string, typeof relRows>();
  for (const r of relRows) {
    const arr = relByIssue.get(r.sourceIssueId) || [];
    arr.push(r);
    relByIssue.set(r.sourceIssueId, arr);
  }
  const attByIssue = new Map<string, typeof attRows>();
  for (const a of attRows) {
    const arr = attByIssue.get(a.entityId) || [];
    arr.push(a);
    attByIssue.set(a.entityId, arr);
  }
  const aliasByIssue = new Map<string, string[]>();
  for (const a of aliasRows) {
    const arr = aliasByIssue.get(a.issueId) || [];
    arr.push(a.oldIdentifier);
    aliasByIssue.set(a.issueId, arr);
  }

  const commentByIssue = options?.includeComments
    ? await loadCommentsByEntityMap('Issue', issueIds, userMap)
    : null;

  return rows.map((r) => ({
    ...r,
    team: teamMap.get(r.teamId) || null,
    state: r.stateId ? stateMap.get(r.stateId) || null : null,
    assignee: r.assigneeId ? userMap.get(r.assigneeId) || null : null,
    creator: r.creatorId ? userMap.get(r.creatorId) || null : null,
    delegate: r.delegateId ? userMap.get(r.delegateId) || null : null,
    project: r.projectId ? projectMap.get(r.projectId) || null : null,
    milestone: r.milestoneId ? milestoneMap.get(r.milestoneId) || null : null,
    cycle: r.cycleId ? cycleMap.get(r.cycleId) || null : null,
    labels: labelByIssue.get(r.id) || [],
    relationships: relByIssue.get(r.id) || [],
    attachments: attByIssue.get(r.id) || [],
    previousIdentifiers: aliasByIssue.get(r.id) || [],
    isSnoozed: r.snoozedUntilAt ? new Date(r.snoozedUntilAt).getTime() > Date.now() : false,
    ...(commentByIssue ? { comments: commentByIssue.get(r.id) || [] } : {}),
  }));
}

export async function getIssueByIdOrIdent(ctx: AuthContext, idOrIdent: string) {
  const issueId = await resolveIssueId(idOrIdent);
  if (!issueId) throw new HttpError(404, '工单不存在');
  const [row] = await db
    .select()
    .from(issues)
    .where(and(eq(issues.id, issueId), eq(issues.workspaceId, ctx.workspaceId)))
    .limit(1);
  if (!row) throw new HttpError(404, '工单不存在');
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  if (!canAccessTeam(accessibleTeamIds, row.teamId)) {
    throw new HttpError(403, '无权访问该工单');
  }
  const [hydrated] = await hydrateIssues([row]);
  const rawChildren = await db.select().from(issues).where(eq(issues.parentId, row.id)).orderBy(asc(issues.sortOrder));
  const childrenRows = accessibleTeamIds === null ? rawChildren : rawChildren.filter((c) => canAccessTeam(accessibleTeamIds, c.teamId));
  const commentRows = await db
    .select()
    .from(comments)
    .where(and(eq(comments.entityType, 'Issue'), eq(comments.entityId, row.id), isNull(comments.deletedAt)))
    .orderBy(asc(comments.createdAt));
  const allUsers = await db.select().from(users);
  const userMap = new Map(allUsers.map((u) => [u.id, sanitizeUser(u)]));
  const userNameMap = buildUserNameMap(userMap);
  const actRows = await db
    .select()
    .from(activityLogs)
    .where(and(eq(activityLogs.entityType, 'Issue'), eq(activityLogs.entityId, row.id)))
    .orderBy(desc(activityLogs.createdAt))
    .limit(100);
  return {
    ...hydrated,
    children: await hydrateIssues(childrenRows),
    comments: commentRows.map((c) => ({ ...c, author: c.authorId ? userMap.get(c.authorId) || null : null })),
    activity: actRows.map((a) => ({
      ...a,
      actor: a.actorId ? userMap.get(a.actorId) || null : null,
      description: formatActivityLogDescription(`工单 ${row.identifier}`, a.action, a.changes, {
        userNames: userNameMap,
      }),
    })),
  };
}

// 团队内原子分配工单序号（确保 10+ 并发建单零撞号）
export async function allocateIssueIdentifier(tx: Pick<typeof db, 'update'>, teamId: string) {
  const [updated] = await tx
    .update(teams)
    .set({ nextIssueNumber: sql`${teams.nextIssueNumber} + 1`, updatedAt: new Date() })
    .where(eq(teams.id, teamId))
    .returning({ key: teams.key, allocated: sql<number>`${teams.nextIssueNumber} - 1` });
  if (!updated) throw new HttpError(404, '找不到目标团队');
  const number = Number(updated.allocated);
  return { number, identifier: `${updated.key}-${number}` };
}

export async function createIssue(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const title = String(input.title || '').trim();
  if (!title) throw new HttpError(400, '工单标题不能为空');

  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  let teamId: string | null = null;
  if (input.team) {
    teamId = await resolveTeamId(ctx.workspaceId, input.team);
    await assertTeamAccess(ctx, teamId, '无权在该团队新建工单');
  } else {
    const teamRows = await db
      .select({ id: teams.id })
      .from(teams)
      .where(and(eq(teams.workspaceId, ctx.workspaceId), isNull(teams.archivedAt)))
      .orderBy(asc(teams.createdAt));
    const allowedTeam = accessibleTeamIds === null ? teamRows[0] : teamRows.find((t) => accessibleTeamIds.has(t.id));
    teamId = allowedTeam?.id || null;
  }
  if (!teamId) {
    throw new HttpError(
      accessibleTeamIds !== null ? 403 : 400,
      accessibleTeamIds !== null ? '当前账号尚未被分配到任何团队，无法新建工单' : '请先创建一个团队再建工单'
    );
  }

  const stateId =
    (input.state ? await resolveStateId(teamId, input.state) : null) ||
    (
      await db
        .select({ id: workflowStates.id })
        .from(workflowStates)
        .where(and(eq(workflowStates.teamId, teamId), eq(workflowStates.isDefault, true)))
        .limit(1)
    )[0]?.id ||
    (await db.select({ id: workflowStates.id }).from(workflowStates).where(eq(workflowStates.teamId, teamId)).limit(1))[0]?.id ||
    null;

  const assigneeId = input.assignee ? await resolveUserId(ctx.workspaceId, input.assignee) : null;
  const delegateId = input.delegate ? await resolveUserId(ctx.workspaceId, input.delegate) : null;
  const parentId = input.parent ? await resolveIssueId(input.parent) : null;
  if (parentId) await assertIssueAccess(ctx, parentId, '无权关联该父工单');
  const projectId = input.project ? await resolveProjectId(ctx.workspaceId, input.project) : null;
  if (projectId) await assertProjectAccess(ctx, projectId, '无权关联该项目');
  const milestoneId = input.milestone ? await resolveMilestoneId(projectId, input.milestone) : null;
  const cycleId = input.cycle ? await resolveCycleId(teamId, input.cycle) : null;
  const labelIds = await resolveLabelIds(ctx.workspaceId, 'issue', teamId, input.labels);

  const rawPriority = unwrapValue<number>(input.priority);
  const priority = typeof rawPriority === 'number' && !Number.isNaN(rawPriority) ? Math.min(4, Math.max(0, Math.round(rawPriority))) : 0;
  const rawEstimate = unwrapValue<number>(input.estimate);
  const rawDue = unwrapValue<string>(input.dueDate);
  const rawSla = unwrapValue<string>(input.slaBreachDate);

  // 收集延后模块字段到兼容槽位（不报错、不丢失）
  const deferredMeta: Record<string, unknown> = {};
  if (input.customerRequest !== undefined) deferredMeta.customerRequest = input.customerRequest;
  if (input.releases !== undefined) deferredMeta.releases = input.releases;

  const created = await db.transaction(async (tx) => {
    const { number, identifier } = await allocateIssueIdentifier(tx, teamId!);
    const [row] = await tx
      .insert(issues)
      .values({
        workspaceId: ctx.workspaceId,
        teamId: teamId!,
        number,
        identifier,
        title,
        description: typeof input.description === 'string' ? input.description : null,
        stateId,
        priority,
        estimate: typeof rawEstimate === 'number' ? rawEstimate : null,
        assigneeId,
        creatorId: ctx.userId,
        delegateId,
        parentId,
        projectId,
        milestoneId,
        cycleId,
        dueDate: typeof rawDue === 'string' ? rawDue : null,
        slaBreachDate: typeof rawSla === 'string' ? new Date(rawSla) : null,
        slaType: typeof input.slaType === 'string' ? input.slaType : null,
        links: Array.isArray(input.links) ? (input.links as Array<{ title?: string; url: string }>) : [],
        formFieldValues: (input.formFieldValues as Record<string, unknown>) || {},
        deferredMeta,
        synced: input.synced === undefined ? true : Boolean(input.synced),
      })
      .returning();

    if (labelIds.length > 0) {
      await tx
        .insert(entityLabels)
        .values(labelIds.map((lid) => ({ labelId: lid, entityType: 'issue', entityId: row.id })))
        .onConflictDoNothing();
    }

    if (Array.isArray(input.relationships)) {
      for (const rel of input.relationships as Array<Record<string, unknown>>) {
        const pair =
          typeof rel.isRelatedTo === 'string'
            ? { target: rel.isRelatedTo, type: 'related' }
            : typeof rel.isBlocking === 'string'
            ? { target: rel.isBlocking, type: 'blocks' }
            : typeof rel.isBlockedBy === 'string'
            ? { target: rel.isBlockedBy, type: 'blocked_by' }
            : typeof rel.isDuplicateOf === 'string'
            ? { target: rel.isDuplicateOf, type: 'duplicate' }
            : null;
        if (!pair) continue;
        try {
          const targetId = await resolveIssueId(pair.target);
          if (targetId) {
            await tx
              .insert(issueRelations)
              .values({ sourceIssueId: row.id, targetIssueId: targetId, type: pair.type })
              .onConflictDoNothing();
          }
        } catch {
          // 局域网宽容处理无效关联目标
        }
      }
    }

    if (Array.isArray(input.subscribers)) {
      for (const s of input.subscribers) {
        try {
          const uid = await resolveUserId(ctx.workspaceId, s);
          if (uid) {
            await tx
              .insert(issueSubscribers)
              .values({ issueId: row.id, userId: uid, kind: 'subscriber' })
              .onConflictDoNothing();
          }
        } catch {
          /* ignore */
        }
      }
    }

    const assignmentPlan = planIssueAssignment({
      mode: 'created',
      identifier: row.identifier,
      title: row.title,
      actorId: ctx.userId,
      actorName: ctx.name,
      previousAssigneeId: null,
      nextAssigneeId: assigneeId,
    });

    await recordActivity(tx, {
      entityType: 'Issue',
      entityId: row.id,
      actorId: ctx.userId,
      action: 'created',
      channel: ctx.channel,
      changes: {
        identifier: row.identifier,
        title: row.title,
        ...assignmentPlan.activityChanges,
      },
    });

    for (const note of assignmentPlan.notifications) {
      await pushNotification(tx, {
        userId: note.userId,
        actorId: ctx.userId,
        entityType: 'Issue',
        entityId: row.id,
        type: note.type,
        summary: note.summary,
      });
    }

    return row;
  });

  const [hydrated] = await hydrateIssues([created]);
  return hydrated;
}

export async function listIssues(ctx: AuthContext, input: Record<string, unknown>) {
  const skip = typeof input.skip === 'number' ? Math.max(0, input.skip) : 0;
  const limit = typeof input.limit === 'number' ? Math.min(500, Math.max(1, input.limit)) : 50;
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  if (accessibleTeamIds !== null && accessibleTeamIds.size === 0) {
    return { nodes: [], total: 0, skip, limit };
  }

  const archiveMode = (input.archiveMode as ArchiveMode) || 'active';
  const conds = [eq(issues.workspaceId, ctx.workspaceId)];
  if (accessibleTeamIds !== null) {
    conds.push(inArray(issues.teamId, [...accessibleTeamIds]));
  }
  if (archiveMode === 'active') {
    conds.push(isNull(issues.archivedAt), isNull(issues.trashedAt));
  } else if (archiveMode === 'archived') {
    conds.push(isNotNull(issues.archivedAt), isNull(issues.trashedAt));
  } else if (archiveMode === 'trashed') {
    conds.push(isNotNull(issues.trashedAt));
  }

  // 解析 view 参数（支持 Team / Project / ProjectMilestone / Cycle / User，并防护非法 UUID）
  const viewFilter = normalizeIssueViewFilter(input.view);
  if (viewFilter.kind === 'empty') {
    return { nodes: [], total: 0, skip, limit };
  }
  if (viewFilter.kind === 'team') {
    if (!canAccessTeam(accessibleTeamIds, viewFilter.teamId)) return { nodes: [], total: 0, skip, limit };
    conds.push(eq(issues.teamId, viewFilter.teamId));
  } else if (viewFilter.kind === 'project') {
    const accessibleProjectIds = await getAccessibleProjectIds(ctx, accessibleTeamIds);
    if (accessibleProjectIds !== null && !accessibleProjectIds.has(viewFilter.projectId)) {
      return { nodes: [], total: 0, skip, limit };
    }
    conds.push(eq(issues.projectId, viewFilter.projectId));
  } else if (viewFilter.kind === 'milestone') {
    const [ms] = await db
      .select({ id: projectMilestones.id, projectId: projectMilestones.projectId })
      .from(projectMilestones)
      .where(eq(projectMilestones.id, viewFilter.milestoneId))
      .limit(1);
    if (!ms) return { nodes: [], total: 0, skip, limit };
    const accessibleProjectIds = await getAccessibleProjectIds(ctx, accessibleTeamIds);
    if (accessibleProjectIds !== null && !accessibleProjectIds.has(ms.projectId)) {
      return { nodes: [], total: 0, skip, limit };
    }
    conds.push(eq(issues.milestoneId, ms.id));
  } else if (viewFilter.kind === 'cycle') {
    conds.push(eq(issues.cycleId, viewFilter.cycleId));
  } else if (viewFilter.kind === 'user') {
    if (viewFilter.facet === 'created') conds.push(eq(issues.creatorId, viewFilter.userId));
    else conds.push(eq(issues.assigneeId, viewFilter.userId));
  }

  // 显式快捷筛选字段（供 REST 与前端使用）
  if (typeof input.teamId === 'string' && input.teamId) {
    if (!canAccessTeam(accessibleTeamIds, input.teamId)) return { nodes: [], total: 0, skip, limit };
    conds.push(eq(issues.teamId, input.teamId));
  }
  if (typeof input.projectId === 'string' && input.projectId) {
    const accessibleProjectIds = await getAccessibleProjectIds(ctx, accessibleTeamIds);
    if (accessibleProjectIds !== null && !accessibleProjectIds.has(input.projectId)) {
      return { nodes: [], total: 0, skip, limit };
    }
    conds.push(eq(issues.projectId, input.projectId));
  }
  if (typeof input.cycleId === 'string' && input.cycleId) conds.push(eq(issues.cycleId, input.cycleId));
  if (typeof input.stateId === 'string' && input.stateId) conds.push(eq(issues.stateId, input.stateId));
  if (typeof input.assigneeId === 'string' && input.assigneeId) conds.push(eq(issues.assigneeId, input.assigneeId));

  const orderByField = String(input.orderBy || 'updatedAt');
  const dir = input.orderDirection === 'ASC' ? asc : desc;
  const orderCol =
    orderByField === 'createdAt'
      ? issues.createdAt
      : orderByField === 'priority'
      ? issues.priority
      : orderByField === 'manual'
      ? issues.sortOrder
      : issues.updatedAt;

  const rawRows = await db
    .select()
    .from(issues)
    .where(and(...conds))
    .orderBy(dir(orderCol));

  let items = await hydrateIssues(rawRows);
  const filter = input.filter as Record<string, unknown> | undefined;
  if (filter && typeof filter === 'object') {
    items = items.filter((it) => matchFilter(it as unknown as Record<string, unknown>, filter));
  }
  if (typeof input.q === 'string' && input.q.trim()) {
    const q = input.q.trim().toLowerCase();
    items = items.filter(
      (it) =>
        it.identifier.toLowerCase().includes(q) ||
        it.title.toLowerCase().includes(q) ||
        (it.description || '').toLowerCase().includes(q)
    );
  }

  const total = items.length;
  const sliced = items.slice(skip, skip + limit);
  const select = input.select as Record<string, unknown> | undefined;
  // 仅当调用方在 select 中显式请求 comments 时，才对最终分页切片按需批量查评论，避免拖慢列表页
  const finalSliced = isFieldSelected(select, 'comments') && sliced.length > 0
    ? await (async () => {
        const cMap = await loadCommentsByEntityMap('Issue', sliced.map((it) => it.id));
        return sliced.map((it) => ({ ...it, comments: cMap.get(it.id) || [] }));
      })()
    : sliced;
  const nodes = select
    ? finalSliced.map((it) => applySelection(it as unknown as Record<string, unknown>, select))
    : finalSliced;

  return { nodes, total, skip, limit };
}

export async function updateIssue(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const issueId = await resolveIssueId(input.issue || input.id || input.identifier);
  if (!issueId) throw new HttpError(400, '缺少工单标识');
  await assertIssueAccess(ctx, issueId, '无权修改该工单');

  const updated = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(issues).where(eq(issues.id, issueId)).limit(1);
    if (!current) throw new HttpError(404, '工单不存在');

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    let targetTeamId = current.teamId;

    if (input.team !== undefined) {
      const nextTeam = await resolveTeamId(ctx.workspaceId, input.team);
      if (nextTeam && nextTeam !== current.teamId) {
        await assertTeamAccess(ctx, nextTeam, '无权将工单移动到该团队');
        const { number, identifier } = await allocateIssueIdentifier(tx, nextTeam);
        await tx
          .insert(issueIdentifierAliases)
          .values({ issueId: current.id, oldIdentifier: current.identifier, reason: 'team_transfer' })
          .onConflictDoNothing();
        patch.teamId = nextTeam;
        patch.number = number;
        patch.identifier = identifier;
        targetTeamId = nextTeam;
      }
    }

    if (typeof input.title === 'string') patch.title = input.title.trim();
    if (input.description !== undefined) patch.description = input.description === null ? null : String(input.description);
    if (input.state !== undefined) {
      patch.stateId = input.state === null ? null : await resolveStateId(targetTeamId, input.state);
    }
    if (input.priority !== undefined) {
      const p = unwrapValue<number>(input.priority);
      patch.priority = typeof p === 'number' ? Math.min(4, Math.max(0, Math.round(p))) : 0;
    }
    if (input.estimate !== undefined) {
      const e = unwrapValue<number>(input.estimate);
      patch.estimate = typeof e === 'number' ? e : null;
    }
    let assigneeProvided = false;
    let nextAssigneeId: string | null = current.assigneeId;
    if (input.assignee !== undefined) {
      assigneeProvided = true;
      nextAssigneeId = input.assignee === null ? null : await resolveUserId(ctx.workspaceId, input.assignee);
      // 仅在实际发生变化时写入 patch，避免重复无变化指派污染审计日志
      if (nextAssigneeId !== current.assigneeId) {
        patch.assigneeId = nextAssigneeId;
      }
    }
    if (input.delegate !== undefined) {
      patch.delegateId = input.delegate === null ? null : await resolveUserId(ctx.workspaceId, input.delegate);
    }
    if (input.parent !== undefined) {
      const nextParentId = input.parent === null ? null : await resolveIssueId(input.parent);
      if (nextParentId) await assertIssueAccess(ctx, nextParentId, '无权关联该父工单');
      patch.parentId = nextParentId;
    }
    if (input.project !== undefined) {
      const nextProjectId = input.project === null ? null : await resolveProjectId(ctx.workspaceId, input.project);
      if (nextProjectId) await assertProjectAccess(ctx, nextProjectId, '无权将工单关联到该项目');
      patch.projectId = nextProjectId;
    }
    if (input.milestone !== undefined) {
      const pid = (patch.projectId as string | null) ?? current.projectId;
      patch.milestoneId = input.milestone === null ? null : await resolveMilestoneId(pid, input.milestone);
    }
    if (input.cycle !== undefined) {
      patch.cycleId = input.cycle === null ? null : await resolveCycleId(targetTeamId, input.cycle);
    }
    if (input.dueDate !== undefined) {
      const d = unwrapValue<string>(input.dueDate);
      patch.dueDate = typeof d === 'string' ? d : null;
    }
    if (input.snoozedUntilAt !== undefined) {
      patch.snoozedUntilAt = input.snoozedUntilAt ? new Date(String(input.snoozedUntilAt)) : null;
    }
    if (input.archived !== undefined) {
      patch.archivedAt = input.archived ? new Date() : null;
    }
    if (Array.isArray(input.links)) patch.links = input.links;
    if (input.sortOrder !== undefined && typeof input.sortOrder === 'number') patch.sortOrder = input.sortOrder;

    // 延后字段合并保存
    if (input.customerRequest !== undefined || input.releases !== undefined) {
      patch.deferredMeta = {
        ...(current.deferredMeta || {}),
        ...(input.customerRequest !== undefined ? { customerRequest: input.customerRequest } : {}),
        ...(input.releases !== undefined ? { releases: input.releases } : {}),
      };
    }

    const [row] = await tx.update(issues).set(patch).where(eq(issues.id, issueId)).returning();

    const activityChanges = Object.keys(patch).reduce<Record<string, unknown>>((acc, k) => {
      if (k !== 'updatedAt') acc[k] = patch[k];
      return acc;
    }, {});

    if (input.labels !== undefined) {
      const mutation = parseLabelMutations(input.labels);
      const existingRows = await tx
        .select({ labelId: entityLabels.labelId })
        .from(entityLabels)
        .where(and(eq(entityLabels.entityType, 'issue'), eq(entityLabels.entityId, issueId)));
      const currentLabelIds = existingRows.map((r) => r.labelId);

      let diff;
      if (mutation.mode === 'delta') {
        const resolvedSteps: Array<{ op: 'add' | 'remove'; resolvedIds: string[] }> = [];
        for (const step of mutation.ops) {
          const resolvedIds = await resolveLabelIds(ctx.workspaceId, 'issue', targetTeamId, step.refs);
          resolvedSteps.push({ op: step.op, resolvedIds });
        }
        diff = computeLabelDiff(currentLabelIds, resolvedSteps);
      } else {
        const targetIds =
          mutation.refs.length > 0
            ? await resolveLabelIds(ctx.workspaceId, 'issue', targetTeamId, mutation.refs)
            : [];
        diff = computeReplaceLabelDiff(currentLabelIds, targetIds);
      }

      if (diff.removedIds.length > 0) {
        await tx
          .delete(entityLabels)
          .where(
            and(
              eq(entityLabels.entityType, 'issue'),
              eq(entityLabels.entityId, issueId),
              inArray(entityLabels.labelId, diff.removedIds)
            )
          );
      }
      if (diff.addedIds.length > 0) {
        await tx
          .insert(entityLabels)
          .values(diff.addedIds.map((lid) => ({ labelId: lid, entityType: 'issue', entityId: issueId })))
          .onConflictDoNothing();
      }
      if (diff.addedIds.length > 0) activityChanges.labelsAdded = diff.addedIds;
      if (diff.removedIds.length > 0) activityChanges.labelsRemoved = diff.removedIds;
    }

    let assignmentPlan = planIssueAssignment({
      mode: 'updated',
      identifier: row.identifier,
      title: row.title,
      actorId: ctx.userId,
      actorName: ctx.name,
      assigneeProvided,
      previousAssigneeId: current.assigneeId,
      nextAssigneeId,
    });

    if (assignmentPlan.changed) {
      // 仅在实际发生改派时查询涉及成员名称，避免拖慢常规字段更新
      const involvedIds = [...new Set([current.assigneeId, nextAssigneeId, ctx.userId].filter(Boolean) as string[])];
      const involvedUsers = involvedIds.length
        ? await tx
            .select({ id: users.id, displayName: users.displayName, name: users.name, email: users.email })
            .from(users)
            .where(inArray(users.id, involvedIds))
        : [];
      const userNameMap = buildUserNameMap(new Map(involvedUsers.map((u) => [u.id, u])));
      assignmentPlan = planIssueAssignment({
        mode: 'updated',
        identifier: row.identifier,
        title: row.title,
        actorId: ctx.userId,
        actorName: userNameMap.get(ctx.userId) || ctx.name,
        assigneeProvided,
        previousAssigneeId: current.assigneeId,
        nextAssigneeId,
        userNames: userNameMap,
      });
      Object.assign(activityChanges, assignmentPlan.activityChanges);
    }

    await recordActivity(tx, {
      entityType: 'Issue',
      entityId: issueId,
      actorId: ctx.userId,
      action: 'updated',
      channel: ctx.channel,
      changes: activityChanges,
    });

    for (const note of assignmentPlan.notifications) {
      await pushNotification(tx, {
        userId: note.userId,
        actorId: ctx.userId,
        entityType: 'Issue',
        entityId: issueId,
        type: note.type,
        summary: note.summary,
      });
    }

    return row;
  });

  const [hydrated] = await hydrateIssues([updated]);
  return hydrated;
}

export async function bulkUpdateIssue(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const targetList = Array.isArray(input.issues || input.ids)
    ? ((input.issues || input.ids) as unknown[])
    : [];
  const updates = (input.update || input.updates || input) as Record<string, unknown>;
  const results = [];
  for (const t of targetList) {
    const cleanPatch = { ...updates };
    delete cleanPatch.issues;
    delete cleanPatch.ids;
    delete cleanPatch.update;
    delete cleanPatch.updates;
    results.push(await updateIssue(ctx, { ...cleanPatch, issue: t }));
  }
  return { count: results.length, issues: results };
}

// 级联进回收站（父工单进回收站时子工单同步进回收站）
export async function deleteIssue(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const issueId = await resolveIssueId(input.issue || input.id || input.identifier);
  if (!issueId) throw new HttpError(400, '缺少工单标识');
  await assertIssueAccess(ctx, issueId, '无权删除该工单');
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  const now = new Date();
  return db.transaction(async (tx) => {
    const ids = [issueId];
    // 收集可访问团队内的子孙工单
    let frontier = [issueId];
    while (frontier.length > 0) {
      const children = await tx
        .select({ id: issues.id, teamId: issues.teamId })
        .from(issues)
        .where(inArray(issues.parentId, frontier));
      const next = children
        .filter((c) => canAccessTeam(accessibleTeamIds, c.teamId))
        .map((c) => c.id)
        .filter((cid) => !ids.includes(cid));
      ids.push(...next);
      frontier = next;
    }
    await tx.update(issues).set({ trashedAt: now, updatedAt: now }).where(inArray(issues.id, ids));
    await recordActivity(tx, {
      entityType: 'Issue',
      entityId: issueId,
      actorId: ctx.userId,
      action: 'trashed',
      channel: ctx.channel,
      changes: { affectedIds: ids },
    });
    return { ok: true, id: issueId, trashedCount: ids.length };
  });
}

export async function restoreIssue(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const issueId = await resolveIssueId(input.issue || input.id || input.identifier);
  if (!issueId) throw new HttpError(400, '缺少工单标识');
  await assertIssueAccess(ctx, issueId, '无权恢复该工单');
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  const now = new Date();
  return db.transaction(async (tx) => {
    const ids = [issueId];
    let frontier = [issueId];
    while (frontier.length > 0) {
      const children = await tx
        .select({ id: issues.id, teamId: issues.teamId })
        .from(issues)
        .where(inArray(issues.parentId, frontier));
      const next = children
        .filter((c) => canAccessTeam(accessibleTeamIds, c.teamId))
        .map((c) => c.id)
        .filter((cid) => !ids.includes(cid));
      ids.push(...next);
      frontier = next;
    }
    await tx.update(issues).set({ trashedAt: null, archivedAt: null, updatedAt: now }).where(inArray(issues.id, ids));
    await recordActivity(tx, {
      entityType: 'Issue',
      entityId: issueId,
      actorId: ctx.userId,
      action: 'restored',
      channel: ctx.channel,
      changes: { affectedIds: ids },
    });
    return { ok: true, id: issueId, restoredCount: ids.length };
  });
}

export async function queryIssueActivity(ctx: AuthContext, input: Record<string, unknown>) {
  const targets = normalizeActivityTargets(
    input,
    'issues',
    ['issue', 'issueId', 'id'],
    '缺少工单标识',
    '工单'
  );
  const isBatch = Array.isArray(input.issues) && input.issues.length > 1;
  const dateRange = parseActivityDateRange(input.dateRange);
  const include = parseActivityInclude(input.include, ['history', 'comments'] as const);
  const paging = normalizeActivityPagination(input);

  // 解析每个目标工单引用（404 标记单条未找到，其余错误正常抛出）
  const resolved: Array<{ ref: unknown; issueId: string | null }> = [];
  for (const ref of targets) {
    try {
      const iid = await resolveIssueId(ref);
      resolved.push({ ref, issueId: iid });
    } catch (err) {
      if (err instanceof HttpError && err.statusCode === 404) {
        resolved.push({ ref, issueId: null });
        continue;
      }
      throw err;
    }
  }

  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  const candidateIds = [...new Set(resolved.map((r) => r.issueId).filter((id): id is string => Boolean(id)))];
  const issueRows =
    candidateIds.length > 0
      ? await db
          .select({ id: issues.id, identifier: issues.identifier, title: issues.title, teamId: issues.teamId })
          .from(issues)
          .where(and(eq(issues.workspaceId, ctx.workspaceId), inArray(issues.id, candidateIds)))
      : [];
  const deniedIds = new Set(issueRows.filter((r) => !canAccessTeam(accessibleTeamIds, r.teamId)).map((r) => r.id));
  if (!isBatch && deniedIds.size > 0) {
    throw new HttpError(403, '无权访问该工单活动');
  }
  const issueMap = new Map(
    issueRows
      .filter((r) => canAccessTeam(accessibleTeamIds, r.teamId))
      .map((r) => [r.id, { id: r.id, identifier: r.identifier, title: r.title }])
  );
  const validIds = [...issueMap.keys()];

  const allUsers = await db.select().from(users);
  const umap = new Map(allUsers.map((u) => [u.id, sanitizeUser(u)]));
  const userNameMap = buildUserNameMap(umap);

  const logsByIssue = new Map<string, Array<typeof activityLogs.$inferSelect>>();
  if (include.has('history') && validIds.length > 0) {
    const logRows = await db
      .select()
      .from(activityLogs)
      .where(and(eq(activityLogs.entityType, 'Issue'), inArray(activityLogs.entityId, validIds)))
      .orderBy(desc(activityLogs.createdAt));
    for (const row of logRows) {
      // 新增评论统一从评论表输出（携带正文且自然过滤软删除），避免与日志重复或泄漏已删评论
      if (row.action === 'comment_added') continue;
      const arr = logsByIssue.get(row.entityId) || [];
      arr.push(row);
      logsByIssue.set(row.entityId, arr);
    }
  }

  const commentsByIssue =
    include.has('comments') && validIds.length > 0
      ? await loadCommentsByEntityMap('Issue', validIds, umap)
      : new Map<string, Awaited<ReturnType<typeof loadCommentsByEntityMap>> extends Map<string, infer V> ? V : never>();

  const results = resolved.map((item) => {
    const issueInfo = item.issueId ? issueMap.get(item.issueId) : undefined;
    if (!issueInfo) {
      return { ref: item.ref, found: false };
    }
    const entries: TimelineEntry[] = [];
    for (const r of logsByIssue.get(issueInfo.id) || []) {
      const iso = new Date(r.createdAt).toISOString();
      const actor = r.actorId ? umap.get(r.actorId) || null : null;
      entries.push({
        id: r.id,
        at: iso,
        type: r.action,
        actor: actor as unknown as Record<string, unknown> | null,
        description: formatActivityLogDescription(`工单 ${issueInfo.identifier}`, r.action, r.changes, {
          userNames: userNameMap,
        }),
        action: r.action,
        channel: r.channel,
        changes: r.changes,
        entityType: r.entityType,
        entityId: r.entityId,
        actorId: r.actorId,
        createdAt: iso,
      });
    }
    for (const c of commentsByIssue.get(issueInfo.id) || []) {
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
    const { timeline, pagination } = filterSortAndPaginateTimeline(entries, dateRange, paging);
    return {
      issue: issueInfo,
      pagination,
      timeline,
    };
  });

  return buildActivityResponse(results, 'issueId', isBatch);
}

export async function suggestIssueProperties(ctx: AuthContext, input: Record<string, unknown>) {
  const field = String(input.field || '').toLowerCase();
  const q = String(input.query || '').toLowerCase();
  const filterBy = <T extends Record<string, unknown>>(arr: T[], keys: string[]) =>
    !q ? arr.slice(0, 30) : arr.filter((x) => keys.some((k) => String(x[k] || '').toLowerCase().includes(q))).slice(0, 30);

  if (field === 'team') return { options: filterBy(await listTeams(ctx), ['name', 'key']) };
  if (field === 'assignee' || field === 'delegate' || field === 'user') return { options: filterBy(await listUsers(ctx), ['name', 'email']) };
  if (field === 'project') {
    const accessibleProjectIds = await getAccessibleProjectIds(ctx);
    const projs = await db.select().from(projects).where(and(eq(projects.workspaceId, ctx.workspaceId), isNull(projects.trashedAt)));
    const visible = accessibleProjectIds === null ? projs : projs.filter((p) => accessibleProjectIds.has(p.id));
    return { options: filterBy(visible, ['name', 'slug']) };
  }
  if (field === 'label' || field === 'labels') {
    const accessibleTeamIds = await getAccessibleTeamIds(ctx);
    const lbs = await db
      .select()
      .from(labels)
      .where(and(eq(labels.workspaceId, ctx.workspaceId), eq(labels.scope, 'issue'), isNull(labels.deletedAt), isNull(labels.retiredAt)));
    const visible =
      accessibleTeamIds === null ? lbs : lbs.filter((l) => !l.teamId || accessibleTeamIds.has(l.teamId));
    return { options: filterBy(visible, ['name']) };
  }
  if (field === 'state') {
    const accessibleTeamIds = await getAccessibleTeamIds(ctx);
    const st = await db.select().from(workflowStates);
    const visible = accessibleTeamIds === null ? st : st.filter((s) => accessibleTeamIds.has(s.teamId));
    return { options: filterBy(visible, ['name', 'type']) };
  }
  if (field === 'cycle') {
    const cy = await db.select().from(cycles).where(isNull(cycles.archivedAt));
    return { options: filterBy(cy, ['name']) };
  }
  if (field === 'milestone') {
    const ms = await db.select().from(projectMilestones);
    return { options: filterBy(ms, ['name']) };
  }
  return { options: [] };
}

// ============== 4. 评论与讨论串 ==============
export async function postComment(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const body = String(input.body || '').trim();
  if (!body) throw new HttpError(400, '评论内容不能为空');

  const parsed = parseCommentTarget(input);
  let entityType = 'Issue';
  let entityId: string | null = null;
  let parentId: string | null = null;

  if (parsed?.kind === 'entity') {
    entityType = parsed.entityType;
    parentId = parsed.parentId;
    if (entityType === 'Issue') {
      entityId = await resolveIssueId(parsed.ref);
    } else if (entityType === 'Project') {
      entityId = await resolveProjectId(ctx.workspaceId, parsed.ref);
    } else {
      entityId = typeof parsed.ref === 'string' ? parsed.ref : unwrapRef(parsed.ref)?.id || null;
    }
  } else if (parsed?.kind === 'reply') {
    const [parent] = await db
      .select()
      .from(comments)
      .where(and(eq(comments.id, parsed.commentId), isNull(comments.deletedAt)))
      .limit(1);
    if (!parent) throw new HttpError(404, '要回复的评论不存在');
    entityType = parent.entityType;
    entityId = parent.entityId;
    parentId = parent.id;
  } else if (parsed?.kind === 'parent_lookup') {
    const [parent] = await db
      .select()
      .from(comments)
      .where(and(eq(comments.id, parsed.parentId), isNull(comments.deletedAt)))
      .limit(1);
    if (!parent) throw new HttpError(404, '父评论不存在');
    entityType = parent.entityType;
    entityId = parent.entityId;
    parentId = parent.id;
  }

  if (!entityId) throw new HttpError(400, '请指定评论挂载的对象');
  await assertEntityAccessForComment(ctx, entityType, entityId);

  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(comments)
      .values({
        entityType,
        entityId: entityId!,
        parentId,
        authorId: ctx.userId,
        body,
      })
      .returning();

    await recordActivity(tx, {
      entityType,
      entityId: entityId!,
      actorId: ctx.userId,
      action: 'comment_added',
      channel: ctx.channel,
      changes: { commentId: row.id },
    });
    return row;
  });
}

export async function editComment(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.comment || input.id)?.id;
  if (!id) throw new HttpError(400, '缺少评论 ID');
  const [existing] = await db.select().from(comments).where(eq(comments.id, id)).limit(1);
  if (!existing) throw new HttpError(404, '评论不存在');
  await assertEntityAccessForComment(ctx, existing.entityType, existing.entityId);
  const [row] = await db
    .update(comments)
    .set({ body: String(input.body || ''), updatedAt: new Date() })
    .where(eq(comments.id, id))
    .returning();
  return row;
}

export async function deleteComment(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.comment || input.id)?.id;
  if (!id) throw new HttpError(400, '缺少评论 ID');
  const [existing] = await db.select().from(comments).where(eq(comments.id, id)).limit(1);
  if (!existing) throw new HttpError(404, '评论不存在');
  await assertEntityAccessForComment(ctx, existing.entityType, existing.entityId);
  const [row] = await db
    .update(comments)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(eq(comments.id, id))
    .returning();
  return { ok: true, id: row.id };
}

export async function resolveComment(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const id = unwrapRef(input.comment || input.id)?.id;
  if (!id) throw new HttpError(400, '缺少评论 ID');
  const [existing] = await db.select().from(comments).where(eq(comments.id, id)).limit(1);
  if (!existing) throw new HttpError(404, '评论不存在');
  await assertEntityAccessForComment(ctx, existing.entityType, existing.entityId);
  const resolved = input.resolved === undefined ? true : Boolean(input.resolved);
  const [row] = await db
    .update(comments)
    .set({
      resolved,
      resolvedById: resolved ? ctx.userId : null,
      resolvedAt: resolved ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(eq(comments.id, id))
    .returning();
  return row;
}

// ============== 5. 迭代周期与分诊值班 ==============
export async function listCycles(ctx: AuthContext, input: Record<string, unknown>) {
  const accessibleTeamIds = await getAccessibleTeamIds(ctx);
  const teamId = input.team || input.teamId ? await resolveTeamId(ctx.workspaceId, input.team || input.teamId) : null;
  if (teamId) {
    await assertTeamAccess(ctx, teamId, '无权查看该团队周期');
    const rows = await db.select().from(cycles).where(eq(cycles.teamId, teamId)).orderBy(desc(cycles.number));
    return { nodes: rows };
  }
  if (accessibleTeamIds !== null) {
    if (accessibleTeamIds.size === 0) return { nodes: [] };
    const rows = await db
      .select()
      .from(cycles)
      .where(inArray(cycles.teamId, [...accessibleTeamIds]))
      .orderBy(desc(cycles.startsAt));
    return { nodes: rows };
  }
  const rows = await db.select().from(cycles).orderBy(desc(cycles.startsAt));
  return { nodes: rows };
}

export async function createCycle(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const teamId = await resolveTeamId(ctx.workspaceId, input.team || input.teamId);
  if (!teamId) throw new HttpError(400, '请指定所属团队');
  await assertTeamAccess(ctx, teamId, '无权在该团队创建周期');
  const existing = await db.select({ number: cycles.number }).from(cycles).where(eq(cycles.teamId, teamId)).orderBy(desc(cycles.number)).limit(1);
  const number = typeof input.number === 'number' ? input.number : (existing[0]?.number || 0) + 1;
  const startsAt = input.startsAt ? new Date(String(input.startsAt)) : new Date();
  const endsAt = input.endsAt ? new Date(String(input.endsAt)) : new Date(startsAt.getTime() + 14 * 86400 * 1000);
  const [row] = await db
    .insert(cycles)
    .values({
      teamId,
      number,
      name: typeof input.name === 'string' ? input.name : `周期 ${number}`,
      description: typeof input.description === 'string' ? input.description : null,
      startsAt,
      endsAt,
      links: Array.isArray(input.links) ? (input.links as Array<{ title?: string; url: string }>) : [],
    })
    .returning();
  return row;
}

export async function updateCycle(ctx: AuthContext, input: Record<string, unknown>) {
  requireWrite(ctx);
  const ref = unwrapRef(input.cycle || input.id);
  if (!ref?.id) throw new HttpError(400, '缺少周期 ID');
  const [existing] = await db.select().from(cycles).where(eq(cycles.id, ref.id)).limit(1);
  if (!existing) throw new HttpError(404, '周期不存在');
  await assertTeamAccess(ctx, existing.teamId, '无权修改该团队周期');
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (typeof input.name === 'string') patch.name = input.name;
  if (typeof input.description === 'string' || input.description === null) patch.description = input.description;
  if (Array.isArray(input.links)) patch.links = input.links;
  const [row] = await db.update(cycles).set(patch).where(eq(cycles.id, ref.id)).returning();
  return row;
}

export async function checkTriageResponsibility(ctx: AuthContext, input: Record<string, unknown>) {
  const teamId = await resolveTeamId(ctx.workspaceId, input.team || input.teamId);
  if (!teamId) throw new HttpError(400, '请指定团队');
  await assertTeamAccess(ctx, teamId, '无权查看该团队分诊值班');
  const [schedule] = await db.select().from(triageSchedules).where(eq(triageSchedules.teamId, teamId)).limit(1);
  if (!schedule || !Array.isArray(schedule.memberIds) || schedule.memberIds.length === 0) {
    return { teamId, assigned: null, note: '该团队尚未配置分诊值班表，可在团队设置中维护。' };
  }
  const anchor = input.anchorDate ? new Date(String(input.anchorDate)) : new Date();
  const days = Math.max(0, Math.floor((anchor.getTime() - new Date(schedule.startsAt).getTime()) / 86400000));
  const idx = Math.floor(days / Math.max(1, schedule.rotationDays)) % schedule.memberIds.length;
  const userId = schedule.memberIds[idx];
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return {
    teamId,
    anchorDate: anchor.toISOString(),
    rotationDays: schedule.rotationDays,
    assigned: user ? sanitizeUser(user) : { id: userId },
  };
}
