/**
 * 成员与团队目录查询共享辅助模块（无数据库依赖，便于直接单元测试）
 * 统一处理 ListUsers / ListTeams 的文本规范化、条件筛选、排序、分页夹紧与字段投影。
 */
import { applySelection } from '@lineargo/domain';

export const DEFAULT_USER_LIMIT = 50;
export const MAX_USER_LIMIT = 250;
export const DEFAULT_TEAM_LIMIT = 25;
export const MAX_TEAM_LIMIT = 50;

export interface ListPaginationInput {
  skip?: unknown;
  limit?: unknown;
  paginate?: boolean;
}

export interface DirectoryUserRecord {
  id: string;
  name?: string | null;
  displayName?: string | null;
  email?: string | null;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
  [key: string]: unknown;
}

export interface DirectoryTeamRecord {
  id: string;
  name?: string | null;
  key?: string | null;
  [key: string]: unknown;
}

export interface FilterUsersOptions extends ListPaginationInput {
  query?: unknown;
  orderBy?: unknown;
  select?: unknown;
  memberUserIds?: Set<string> | null;
}

export interface FilterTeamsOptions extends ListPaginationInput {
  query?: unknown;
  select?: unknown;
  ownerTeamIds?: Set<string> | null;
}

// 统一做大小写与重音（变音符号）不敏感规范化，对齐 ListUsers 契约
export function normalizeSearchText(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export function normalizeDirectoryPagination(
  input: ListPaginationInput,
  defaultLimit: number,
  maxLimit: number
): { skip: number; limit: number } | null {
  const hasExplicitPaging =
    typeof input.skip === 'number' || typeof input.limit === 'number' || Boolean(input.paginate);
  if (!hasExplicitPaging) return null;

  const rawSkip = typeof input.skip === 'number' && Number.isFinite(input.skip) ? Math.floor(input.skip) : 0;
  const skip = Math.max(0, rawSkip);
  const rawLimit =
    typeof input.limit === 'number' && Number.isFinite(input.limit) ? Math.floor(input.limit) : defaultLimit;
  const limit = Math.min(maxLimit, Math.max(1, rawLimit));
  return { skip, limit };
}

function toTimestampMs(value: Date | string | null | undefined): number {
  if (!value) return 0;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

function toSelectObject(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  return Object.keys(obj).length > 0 ? obj : null;
}

export function filterSortAndPaginateUsers<T extends DirectoryUserRecord>(
  rows: T[],
  options: FilterUsersOptions = {}
): Array<T | Record<string, unknown>> {
  let result = [...rows];

  if (options.memberUserIds) {
    result = result.filter((u) => options.memberUserIds!.has(u.id));
  }

  const normalizedQuery = typeof options.query === 'string' ? normalizeSearchText(options.query) : '';
  if (normalizedQuery) {
    result = result.filter((u) => {
      const candidates = [u.name, u.displayName, u.email];
      return candidates.some((val) => typeof val === 'string' && normalizeSearchText(val).includes(normalizedQuery));
    });
  }

  // 仅在显式指定 orderBy（含 MCP 默认 updatedAt）时启用最新优先 + ID 降序，保留 Web 端既有创建时间升序
  const orderBy =
    options.orderBy === 'createdAt' || options.orderBy === 'updatedAt' ? options.orderBy : null;
  if (orderBy) {
    result.sort((a, b) => {
      const diff = toTimestampMs(b[orderBy]) - toTimestampMs(a[orderBy]);
      if (diff !== 0) return diff;
      if (a.id === b.id) return 0;
      return b.id.localeCompare(a.id);
    });
  } else {
    result.sort((a, b) => {
      const diff = toTimestampMs(a.createdAt) - toTimestampMs(b.createdAt);
      if (diff !== 0) return diff;
      return a.id.localeCompare(b.id);
    });
  }

  const paging = normalizeDirectoryPagination(options, DEFAULT_USER_LIMIT, MAX_USER_LIMIT);
  if (paging) {
    result = result.slice(paging.skip, paging.skip + paging.limit);
  }

  const select = toSelectObject(options.select);
  if (select) {
    return result.map((u) => applySelection(u as Record<string, unknown>, select));
  }
  return result;
}

export function filterAndPaginateTeams<T extends DirectoryTeamRecord>(
  rows: T[],
  options: FilterTeamsOptions = {}
): Array<T | Record<string, unknown>> {
  let result = [...rows];

  if (options.ownerTeamIds) {
    result = result.filter((t) => options.ownerTeamIds!.has(t.id));
  }

  const normalizedQuery = typeof options.query === 'string' ? normalizeSearchText(options.query) : '';
  if (normalizedQuery) {
    result = result.filter((t) => {
      const candidates = [t.name, t.key];
      return candidates.some((val) => typeof val === 'string' && normalizeSearchText(val).includes(normalizedQuery));
    });
  }

  const paging = normalizeDirectoryPagination(options, DEFAULT_TEAM_LIMIT, MAX_TEAM_LIMIT);
  if (paging) {
    result = result.slice(paging.skip, paging.skip + paging.limit);
  }

  const select = toSelectObject(options.select);
  if (select) {
    return result.map((t) => applySelection(t as Record<string, unknown>, select));
  }
  return result;
}
