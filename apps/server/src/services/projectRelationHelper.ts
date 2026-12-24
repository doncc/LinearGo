/**
 * 项目团队关联、主负责团队回退及项目/工单视图筛选纯辅助模块（无数据库依赖，供服务端与单测共用）
 */
import { HttpError } from './context.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TeamDeltaOp = {
  op: 'add' | 'remove';
  refs: unknown[];
};

export type ParsedTeamMutation =
  | { mode: 'delta'; ops: TeamDeltaOp[] }
  | { mode: 'replace'; refs: unknown[] };

export interface TeamLinkDiff {
  beforeIds: string[];
  afterIds: string[];
  addedIds: string[];
  removedIds: string[];
}

export type ProjectViewFilter =
  | { kind: 'all' }
  | { kind: 'team'; teamId: string }
  | { kind: 'label'; labelId: string }
  | { kind: 'empty' };

export type IssueViewFilter =
  | { kind: 'all' }
  | { kind: 'team'; teamId: string }
  | { kind: 'project'; projectId: string }
  | { kind: 'milestone'; milestoneId: string }
  | { kind: 'cycle'; cycleId: string }
  | { kind: 'user'; userId: string; facet?: string }
  | { kind: 'empty' };

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTeamDeltaCandidate(item: unknown): boolean {
  if (!isPlainObject(item)) return false;
  if ('ids' in item) return true;
  if (item.type === 'add' || item.type === 'remove') return true;
  if (typeof item.type === 'string' && !('id' in item) && !('key' in item) && !('name' in item)) return true;
  return false;
}

/**
 * 解析 UpdateProject 的 teams 参数：
 * - 官方 MCP 契约为增量数组：[{ type: 'add' | 'remove', ids: uuid[] }]
 * - 同时兼容 Web 端或旧调用传入的引用数组：[{ id } | { key } | { name }]
 * - 拒绝混传、非数组或非法操作类型，避免误删现有关联团队
 */
export function parseProjectTeamMutations(raw: unknown): ParsedTeamMutation {
  if (!Array.isArray(raw)) {
    throw new HttpError(400, 'teams 参数必须是数组');
  }
  if (raw.length === 0) {
    return { mode: 'replace', refs: [] };
  }

  let deltaCount = 0;
  for (const item of raw) {
    if (isTeamDeltaCandidate(item)) deltaCount++;
  }
  if (deltaCount === 0) {
    return { mode: 'replace', refs: raw };
  }
  if (deltaCount !== raw.length) {
    throw new HttpError(400, 'teams 参数不支持混合增量操作与全量列表');
  }

  const ops: TeamDeltaOp[] = [];
  for (const item of raw) {
    const obj = item as Record<string, unknown>;
    if (obj.type !== 'add' && obj.type !== 'remove') {
      throw new HttpError(400, `不支持的 teams 操作类型: ${String(obj.type)}`);
    }
    if (!Array.isArray(obj.ids) || obj.ids.length === 0) {
      throw new HttpError(400, 'teams 增量操作的 ids 必须是非空数组');
    }
    ops.push({ op: obj.type, refs: obj.ids });
  }
  return { mode: 'delta', ops };
}

/**
 * 按顺序计算增量变更后的团队集合与净增删差异
 */
export function applyProjectTeamMutations(
  currentIds: Iterable<string>,
  steps: Array<{ op: 'add' | 'remove'; resolvedIds: string[] }>
): TeamLinkDiff {
  const before = new Set(currentIds);
  const next = new Set(currentIds);
  for (const step of steps) {
    if (step.op === 'add') {
      for (const id of step.resolvedIds) next.add(id);
    } else {
      for (const id of step.resolvedIds) next.delete(id);
    }
  }
  return {
    beforeIds: [...before],
    afterIds: [...next],
    addedIds: [...next].filter((id) => !before.has(id)),
    removedIds: [...before].filter((id) => !next.has(id)),
  };
}

/**
 * 计算全量替换模式下的团队净增删差异
 */
export function computeReplaceTeamDiff(
  currentIds: Iterable<string>,
  targetIds: Iterable<string>
): TeamLinkDiff {
  const before = new Set(currentIds);
  const next = new Set(targetIds);
  return {
    beforeIds: [...before],
    afterIds: [...next],
    addedIds: [...next].filter((id) => !before.has(id)),
    removedIds: [...before].filter((id) => !next.has(id)),
  };
}

/**
 * 同步主导团队与关联团队集合：
 * - 显式指定 leadTeamId 时，若该团队尚不在关联团队列表里则自动补入（与官方契约一致）
 * - 未显式指定但原主导团队已被移除时，自动回退到剩余关联团队第一个（或 null），防止悬挂权限
 */
export function resolveNextLeadTeamId(params: {
  currentLeadTeamId: string | null;
  explicitLeadTeamId: string | null | undefined;
  nextTeamIds: string[];
}): { leadTeamId: string | null; finalTeamIds: string[] } {
  const finalTeamIds = [...new Set(params.nextTeamIds)];
  if (params.explicitLeadTeamId === null) {
    return { leadTeamId: null, finalTeamIds };
  }
  if (typeof params.explicitLeadTeamId === 'string') {
    if (!finalTeamIds.includes(params.explicitLeadTeamId)) {
      finalTeamIds.push(params.explicitLeadTeamId);
    }
    return { leadTeamId: params.explicitLeadTeamId, finalTeamIds };
  }
  if (params.currentLeadTeamId && finalTeamIds.includes(params.currentLeadTeamId)) {
    return { leadTeamId: params.currentLeadTeamId, finalTeamIds };
  }
  return { leadTeamId: finalTeamIds[0] || null, finalTeamIds };
}

/**
 * 解析 ListProjects 的 view 参数，非有效 UUID 时安全归为 empty 避免数据库报错
 */
export function normalizeProjectViewFilter(rawView: unknown): ProjectViewFilter {
  if (!isPlainObject(rawView)) return { kind: 'all' };
  const type = rawView.type;
  if (type === 'Team') {
    const tid = typeof rawView.teamId === 'string' ? rawView.teamId.trim() : '';
    return isValidUuid(tid) ? { kind: 'team', teamId: tid } : { kind: 'empty' };
  }
  if (type === 'ProjectLabel') {
    const lid = typeof rawView.projectLabelId === 'string' ? rawView.projectLabelId.trim() : '';
    return isValidUuid(lid) ? { kind: 'label', labelId: lid } : { kind: 'empty' };
  }
  return { kind: 'all' };
}

/**
 * 解析 ListIssues 的 view 参数，补充 ProjectMilestone 支持并防护非法 UUID
 */
export function normalizeIssueViewFilter(rawView: unknown): IssueViewFilter {
  if (!isPlainObject(rawView)) return { kind: 'all' };
  const type = rawView.type;
  if (type === 'Team' && rawView.teamId !== undefined) {
    const tid = typeof rawView.teamId === 'string' ? rawView.teamId.trim() : '';
    return isValidUuid(tid) ? { kind: 'team', teamId: tid } : { kind: 'empty' };
  }
  if (type === 'Project' && rawView.projectId !== undefined) {
    const pid = typeof rawView.projectId === 'string' ? rawView.projectId.trim() : '';
    return isValidUuid(pid) ? { kind: 'project', projectId: pid } : { kind: 'empty' };
  }
  if (type === 'ProjectMilestone') {
    const mid = typeof rawView.projectMilestoneId === 'string' ? rawView.projectMilestoneId.trim() : '';
    return isValidUuid(mid) ? { kind: 'milestone', milestoneId: mid } : { kind: 'empty' };
  }
  if (type === 'Cycle' && rawView.cycleId !== undefined) {
    const cid = typeof rawView.cycleId === 'string' ? rawView.cycleId.trim() : '';
    return isValidUuid(cid) ? { kind: 'cycle', cycleId: cid } : { kind: 'empty' };
  }
  if (type === 'User' && rawView.userId !== undefined) {
    const uid = typeof rawView.userId === 'string' ? rawView.userId.trim() : '';
    return isValidUuid(uid)
      ? { kind: 'user', userId: uid, facet: typeof rawView.facet === 'string' ? rawView.facet : undefined }
      : { kind: 'empty' };
  }
  return { kind: 'all' };
}

/**
 * 构建项目列表排序比较函数，对齐 ListProjects 契约的 orderBy 与 orderDirection
 */
export function buildProjectSortComparator<
  T extends { name: string; createdAt: string | Date; updatedAt: string | Date }
>(orderBy?: string, orderDirection?: string): (a: T, b: T) => number {
  const field = orderBy || 'updatedAt';
  const dir = orderDirection === 'ASC' ? 1 : -1;
  return (a, b) => {
    if (field === 'name') {
      return a.name.localeCompare(b.name, 'zh-CN') * dir;
    }
    if (field === 'createdAt') {
      return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * dir;
    }
    // manual 暂无独立排序列时沿用最近更新时间作为稳定顺序
    return (new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime()) * dir;
  };
}
