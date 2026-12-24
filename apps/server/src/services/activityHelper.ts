/**
 * 活动时间线查询共享辅助模块
 * 统一服务 QueryIssueActivity 与 QueryProjectActivity：
 * - 目标列表规范化（兼容官方数组结构与旧单值参数，限制 1～10 项）
 * - 时间范围校验与闭区间过滤
 * - 活动类型筛选规范化
 * - 倒序排序、分页切片与统一返回包装（单目标兼容旧字段）
 */
import { HttpError } from './context.js';
import { formatAssigneeActivityDescription } from './assignmentHelper.js';

export const MAX_ACTIVITY_TARGETS = 10;
export const DEFAULT_ACTIVITY_LIMIT = 50;
export const MAX_ACTIVITY_LIMIT = 100;

export interface ParsedDateRange {
  fromMs: number | null;
  toMs: number | null;
}

export interface ActivityPagination {
  total: number;
  skip: number;
  limit: number;
  hasMore: boolean;
}

export interface NormalizedPagination {
  skip: number;
  limit: number;
}

export interface TimelineEntry {
  id: string;
  at: string;
  type: string;
  actor: Record<string, unknown> | null;
  description: string;
  action?: string;
  channel?: string;
  changes?: Record<string, unknown>;
  comment?: Record<string, unknown>;
  update?: Record<string, unknown>;
  // 兼容旧版 activity_logs 字段
  entityType?: string;
  entityId?: string;
  actorId?: string | null;
  createdAt?: string;
}

/**
 * 解析目标引用列表：
 * 优先读取官方数组字段（issues / projects），不存在时兼容旧单值字段（issue / issueId / id 等）。
 */
export function normalizeActivityTargets(
  input: Record<string, unknown>,
  arrayKey: string,
  legacyKeys: string[],
  missingMessage: string,
  label: string
): unknown[] {
  const rawArr = input[arrayKey];
  if (rawArr !== undefined) {
    if (!Array.isArray(rawArr) || rawArr.length === 0) {
      throw new HttpError(400, missingMessage);
    }
    if (rawArr.length > MAX_ACTIVITY_TARGETS) {
      throw new HttpError(400, `单次最多查询 ${MAX_ACTIVITY_TARGETS} 个${label}`);
    }
    return rawArr;
  }

  for (const k of legacyKeys) {
    const val = input[k];
    if (val !== undefined && val !== null && val !== '') {
      return [val];
    }
  }
  throw new HttpError(400, missingMessage);
}

/**
 * 解析并校验可选的 ISO 时间范围参数（闭区间 [from, to]）。
 */
export function parseActivityDateRange(raw: unknown): ParsedDateRange {
  if (raw === undefined || raw === null) {
    return { fromMs: null, toMs: null };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, 'dateRange 参数格式无效');
  }
  const obj = raw as Record<string, unknown>;
  const parseOne = (val: unknown, name: 'from' | 'to'): number | null => {
    if (val === undefined || val === null || val === '') return null;
    if (typeof val !== 'string') {
      throw new HttpError(400, `dateRange.${name} 必须为 ISO 8601 时间字符串`);
    }
    const ms = Date.parse(val);
    if (Number.isNaN(ms)) {
      throw new HttpError(400, `dateRange.${name} 不是有效的时间格式: ${val}`);
    }
    return ms;
  };
  return {
    fromMs: parseOne(obj.from, 'from'),
    toMs: parseOne(obj.to, 'to'),
  };
}

/**
 * 解析活动类型筛选集合：未传时默认返回全部允许类型；非法值自动忽略。
 */
export function parseActivityInclude<T extends string>(raw: unknown, allowed: readonly T[]): Set<T> {
  if (!Array.isArray(raw) || raw.length === 0) {
    return new Set(allowed);
  }
  const valid = new Set<T>();
  const allowedSet = new Set<string>(allowed);
  for (const item of raw) {
    if (typeof item === 'string' && allowedSet.has(item)) {
      valid.add(item as T);
    }
  }
  return valid.size > 0 ? valid : new Set(allowed);
}

/**
 * 规范化分页参数：skip >= 0，1 <= limit <= 100（默认 50）。
 */
export function normalizeActivityPagination(input: Record<string, unknown>): NormalizedPagination {
  const rawLimit = typeof input.limit === 'number' ? input.limit : Number(input.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(MAX_ACTIVITY_LIMIT, Math.max(1, Math.floor(rawLimit)))
    : DEFAULT_ACTIVITY_LIMIT;

  const rawSkip = typeof input.skip === 'number' ? input.skip : Number(input.skip);
  const skip = Number.isFinite(rawSkip) && rawSkip >= 0 ? Math.floor(rawSkip) : 0;

  return { skip, limit };
}

/**
 * 对时间线条目做时间范围过滤、倒序排序（同时间戳按 id 稳定降序）与分页切片。
 */
export function filterSortAndPaginateTimeline(
  entries: TimelineEntry[],
  dateRange: ParsedDateRange,
  paging: NormalizedPagination
): { timeline: TimelineEntry[]; pagination: ActivityPagination } {
  const invalidWindow =
    dateRange.fromMs !== null && dateRange.toMs !== null && dateRange.fromMs > dateRange.toMs;

  const filtered = invalidWindow
    ? []
    : entries.filter((item) => {
        const ms = Date.parse(item.at);
        if (Number.isNaN(ms)) return false;
        if (dateRange.fromMs !== null && ms < dateRange.fromMs) return false;
        if (dateRange.toMs !== null && ms > dateRange.toMs) return false;
        return true;
      });

  filtered.sort((a, b) => {
    const diff = Date.parse(b.at) - Date.parse(a.at);
    if (diff !== 0) return diff;
    return b.id.localeCompare(a.id);
  });

  const total = filtered.length;
  const sliced = filtered.slice(paging.skip, paging.skip + paging.limit);
  return {
    timeline: sliced,
    pagination: {
      total,
      skip: paging.skip,
      limit: paging.limit,
      hasMore: paging.skip + sliced.length < total,
    },
  };
}

/**
 * 为活动日志生成可读的中文描述摘要。
 * 可选传入 userNames 以在工单创建与改派时解析成员姓名；省略时保持既有兼容行为。
 */
export function formatActivityLogDescription(
  entityLabel: string,
  action: string,
  changes?: Record<string, unknown> | null,
  options?: { userNames?: Map<string, string> }
): string {
  const assigneeDesc = formatAssigneeActivityDescription(
    entityLabel,
    action,
    changes,
    options?.userNames
  );
  if (assigneeDesc) return assigneeDesc;

  const keys = changes ? Object.keys(changes) : [];
  switch (action) {
    case 'created':
      return `创建了${entityLabel}`;
    case 'trashed':
      return `将${entityLabel}移入回收站`;
    case 'restored':
      return `从回收站恢复了${entityLabel}`;
    case 'updated':
      return keys.length > 0 ? `更新了${entityLabel}字段：${keys.join('、')}` : `更新了${entityLabel}`;
    case 'comment_added':
      return `新增了评论`;
    default:
      return keys.length > 0 ? `${entityLabel}变更（${action}）：${keys.join('、')}` : `${entityLabel}变更（${action}）`;
  }
}

/**
 * 判断字段筛选对象是否显式请求了指定字段（仅 true 或非假对象算请求）。
 */
export function isFieldSelected(
  select: Record<string, unknown> | undefined | null,
  field: string
): boolean {
  if (!select || typeof select !== 'object') return false;
  return Boolean(select[field]);
}

/**
 * 统一构造单目标或多目标活动查询返回值：
 * - 单目标：返回顶层结构并附带旧别名字段（issueId / projectId 与 items），兼顾新旧调用方。
 * - 多目标：返回包含 results 数组的批量结构，每个目标携带独立分页与时间线。
 */
export function buildActivityResponse<T extends Record<string, unknown>>(
  results: T[],
  legacyIdKey: 'issueId' | 'projectId',
  isBatch: boolean
) {
  if (!isBatch && results.length === 1) {
    const single = results[0];
    if ('found' in single && single.found === false) {
      return single;
    }
    const entityObj = single[legacyIdKey === 'issueId' ? 'issue' : 'project'] as Record<string, unknown> | undefined;
    return {
      ...single,
      [legacyIdKey]: entityObj?.id ?? single[legacyIdKey],
      items: single.timeline,
    };
  }
  return {
    count: results.length,
    results,
  };
}
