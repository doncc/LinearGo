/**
 * @lineargo/domain
 * 核心领域抽象：状态机、通用筛选与投影器、引用解包器、外部服务适配器接口与降级标记。
 */
import type { WorkflowStateType } from '@lineargo/contracts';

// ============== 1. 降级响应包装 ==============
export interface DegradedMeta {
  degraded: true;
  adapter: string;
  reason: string;
}

export function withDegradedNotice<T extends Record<string, unknown>>(
  data: T,
  adapter: string,
  reason: string
): T & { _linearGoNotice: DegradedMeta } {
  return {
    ...data,
    _linearGoNotice: { degraded: true, adapter, reason },
  };
}

// ============== 2. 状态机定义 ==============
// 工单状态分类流转规则（允许同分类与跨分类调整，但保留显式状态元数据）
export const WORKFLOW_STATE_ORDER: Record<WorkflowStateType, number> = {
  triage: 0,
  backlog: 1,
  unstarted: 2,
  started: 3,
  completed: 4,
  canceled: 5,
};

export const WORKFLOW_STATE_LABEL_ZH: Record<WorkflowStateType, string> = {
  triage: '待分诊',
  backlog: '待规划',
  unstarted: '未开始',
  started: '进行中',
  completed: '已完成',
  canceled: '已取消',
};

export const PRIORITY_LABEL_ZH: Record<number, string> = {
  0: '无优先级',
  1: '紧急',
  2: '高',
  3: '中',
  4: '低',
};

export type ArchiveMode = 'active' | 'archived' | 'trashed' | 'all';

export type ImportBatchStatus =
  | 'uploaded'
  | 'previewed'
  | 'importing'
  | 'completed'
  | 'failed'
  | 'rolled_back';

const IMPORT_TRANSITIONS: Record<ImportBatchStatus, ImportBatchStatus[]> = {
  uploaded: ['previewed', 'failed'],
  previewed: ['importing', 'failed'],
  importing: ['completed', 'failed', 'rolled_back'],
  completed: ['importing'], // 允许幂等重跑
  failed: ['previewed', 'importing', 'rolled_back'],
  rolled_back: ['previewed'],
};

export function canTransitionImportStatus(
  from: ImportBatchStatus,
  to: ImportBatchStatus
): boolean {
  return IMPORT_TRANSITIONS[from]?.includes(to) ?? false;
}

// ============== 3. 通用引用解包器 ==============
export interface UnwrappedRef {
  id?: string;
  key?: string;
  name?: string;
  email?: string;
  slug?: string;
  type?: string;
  identifier?: string;
  raw: unknown;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// 与官方 MCP 契约一致的邮箱格式，用于将裸邮箱字符串识别为 email 引用且避免误判 URL
const EMAIL_RE = /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;

/**
 * 将 Linear MCP 中多形态包装对象（{ id } / { key } / { name } / { email } / { type } / 裸字符串）
 * 统一规范化为 UnwrappedRef，消除各工具重复判断分支。
 * 非 UUID 的 id（如工单短编号 ENG-101 或项目短名）自动落入 identifier/slug，避免误查 PostgreSQL UUID 主键列报错。
 */
export function unwrapRef(input: unknown): UnwrappedRef | null {
  if (input === null || input === undefined) return null;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return null;
    if (UUID_RE.test(trimmed)) return { id: trimmed, raw: input };
    const ref: UnwrappedRef = { identifier: trimmed, name: trimmed, key: trimmed, raw: input };
    if (EMAIL_RE.test(trimmed)) {
      ref.email = trimmed;
    }
    return ref;
  }
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { raw: input };
  }
  const obj = input as Record<string, unknown>;
  const ref: UnwrappedRef = { raw: input };
  const assignIdOrAlias = (val: unknown) => {
    if (typeof val !== 'string') return;
    const trimmed = val.trim();
    if (!trimmed) return;
    if (UUID_RE.test(trimmed)) {
      ref.id = trimmed;
    } else {
      if (!ref.identifier) ref.identifier = trimmed;
      if (!ref.slug) ref.slug = trimmed;
    }
  };
  if (typeof obj.key === 'string') ref.key = obj.key;
  if (typeof obj.name === 'string') ref.name = obj.name;
  if (typeof obj.email === 'string') ref.email = obj.email;
  if (typeof obj.slug === 'string') ref.slug = obj.slug;
  if (typeof obj.type === 'string') ref.type = obj.type;
  if (typeof obj.identifier === 'string') ref.identifier = obj.identifier;
  assignIdOrAlias(obj.id);
  assignIdOrAlias(obj.issueId);
  assignIdOrAlias(obj.projectId);
  assignIdOrAlias(obj.teamId);
  assignIdOrAlias(obj.userId);
  assignIdOrAlias(obj.labelId);
  assignIdOrAlias(obj.cycleId);
  assignIdOrAlias(obj.documentId);
  assignIdOrAlias(obj.viewId);
  assignIdOrAlias(obj.templateId);
  assignIdOrAlias(obj.milestoneId);
  if (typeof obj.url === 'string') {
    // 兼容从 Linear 风格 URL 或短编号中提取标识
    const m = obj.url.match(/([A-Z]{1,7}-\d+)/i);
    if (m) ref.identifier = m[1].toUpperCase();
  }
  return ref;
}

// 统一解包值或 { value } / { date } / { number } / { none: true } 等包装字段
export function unwrapValue<T = unknown>(input: unknown): T | null | undefined {
  if (input === undefined) return undefined;
  if (input === null) return null;
  if (typeof input === 'object' && !Array.isArray(input)) {
    const obj = input as Record<string, unknown>;
    if (obj.none === true || obj.clear === true) return null;
    if ('value' in obj) return obj.value as T;
    if ('date' in obj) return obj.date as T;
    if ('number' in obj) return obj.number as T;
    if ('id' in obj && Object.keys(obj).length === 1) return obj.id as T;
  }
  return input as T;
}

// ============== 4. 通用内存筛选 AST 评估器（与数据库初筛配合） ==============
function matchScalar(actual: unknown, cond: unknown): boolean {
  if (cond === null || cond === undefined) return actual === null || actual === undefined;
  if (typeof cond !== 'object' || Array.isArray(cond)) {
    return actual === cond;
  }
  const ops = cond as Record<string, unknown>;
  for (const [op, expected] of Object.entries(ops)) {
    switch (op) {
      case 'eq':
        if (actual !== expected) return false;
        break;
      case 'neq':
        if (actual === expected) return false;
        break;
      case 'null':
        if (Boolean(expected) !== (actual === null || actual === undefined)) return false;
        break;
      case 'in':
        if (!Array.isArray(expected) || !expected.includes(actual)) return false;
        break;
      case 'nin':
        if (Array.isArray(expected) && expected.includes(actual)) return false;
        break;
      case 'contains':
        if (typeof actual !== 'string' || typeof expected !== 'string' || !actual.includes(expected)) return false;
        break;
      case 'containsIgnoreCase':
        if (
          typeof actual !== 'string' ||
          typeof expected !== 'string' ||
          !actual.toLowerCase().includes(expected.toLowerCase())
        ) {
          return false;
        }
        break;
      case 'startsWith':
        if (typeof actual !== 'string' || typeof expected !== 'string' || !actual.startsWith(expected)) return false;
        break;
      case 'gt':
        if (actual == null || !(String(actual) > String(expected)) && !(Number(actual) > Number(expected))) return false;
        break;
      case 'gte':
        if (actual == null || !(String(actual) >= String(expected)) && !(Number(actual) >= Number(expected))) return false;
        break;
      case 'lt':
        if (actual == null || !(String(actual) < String(expected)) && !(Number(actual) < Number(expected))) return false;
        break;
      case 'lte':
        if (actual == null || !(String(actual) <= String(expected)) && !(Number(actual) <= Number(expected))) return false;
        break;
      case 'some':
        if (!Array.isArray(actual) || !actual.some((el) => matchFilter(el as Record<string, unknown>, expected as Record<string, unknown>))) {
          return false;
        }
        break;
      case 'every':
        if (!Array.isArray(actual) || !actual.every((el) => matchFilter(el as Record<string, unknown>, expected as Record<string, unknown>))) {
          return false;
        }
        break;
      default: {
        // 支持嵌套对象字段筛选（如 state: { type: { eq: 'started' } }）
        if (actual && typeof actual === 'object' && !Array.isArray(actual)) {
          if (!matchScalar((actual as Record<string, unknown>)[op], expected)) return false;
        } else {
          return false;
        }
      }
    }
  }
  return true;
}

export function matchFilter(
  record: Record<string, unknown>,
  filter?: Record<string, unknown> | null
): boolean {
  if (!filter || Object.keys(filter).length === 0) return true;
  for (const [key, cond] of Object.entries(filter)) {
    if (key === 'and') {
      if (Array.isArray(cond) && !cond.every((c) => matchFilter(record, c as Record<string, unknown>))) return false;
      continue;
    }
    if (key === 'or') {
      if (Array.isArray(cond) && !cond.some((c) => matchFilter(record, c as Record<string, unknown>))) return false;
      continue;
    }
    if (key === 'not') {
      if (cond && matchFilter(record, cond as Record<string, unknown>)) return false;
      continue;
    }
    const actual = record[key];
    // 兼容把 { eq: uuid } 写到关联对象的 id 字段上
    if (
      actual &&
      typeof actual === 'object' &&
      !Array.isArray(actual) &&
      typeof cond === 'object' &&
      cond !== null &&
      ('eq' in cond || 'neq' in cond || 'in' in cond)
    ) {
      const idVal = (actual as Record<string, unknown>).id;
      if (!matchScalar(idVal, cond)) return false;
      continue;
    }
    if (!matchScalar(actual, cond)) return false;
  }
  return true;
}

// ============== 5. 字段投影器（select / offset / limit / grep） ==============
export function applySelection<T extends Record<string, unknown>>(
  record: T,
  select?: Record<string, unknown> | null
): Record<string, unknown> {
  if (!select || Object.keys(select).length === 0) return record;
  const out: Record<string, unknown> = { id: record.id };
  for (const [field, spec] of Object.entries(select)) {
    if (!spec) continue;
    const val = record[field];
    if (spec === true) {
      out[field] = val;
      continue;
    }
    if (typeof spec === 'object' && !Array.isArray(spec)) {
      const s = spec as Record<string, unknown>;
      if (typeof val === 'string') {
        let text = val;
        if (typeof s.grep === 'string' && s.grep) {
          const lines = text.split('\n').filter((l) => l.toLowerCase().includes((s.grep as string).toLowerCase()));
          text = lines.join('\n');
        }
        const offset = typeof s.offset === 'number' ? s.offset : 0;
        const limit = typeof s.limit === 'number' ? s.limit : text.length;
        out[field] = text.slice(offset, offset + limit);
      } else if (Array.isArray(val)) {
        const offset = typeof s.offset === 'number' ? s.offset : 0;
        const limit = typeof s.limit === 'number' ? s.limit : val.length;
        let sliced = val.slice(offset, offset + limit);
        if (s.select && typeof s.select === 'object') {
          sliced = sliced.map((item) =>
            item && typeof item === 'object'
              ? applySelection(item as Record<string, unknown>, s.select as Record<string, unknown>)
              : item
          );
        }
        out[field] = sliced;
      } else if (val && typeof val === 'object' && s.select && typeof s.select === 'object') {
        out[field] = applySelection(val as Record<string, unknown>, s.select as Record<string, unknown>);
      } else {
        out[field] = val;
      }
    }
  }
  return out;
}

// ============== 6. 4 个外部服务适配器接口 ==============
export interface ChatChannelAdapter {
  readonly name: string;
  createProjectChannel(input: {
    projectId: string;
    projectName: string;
    requestedChannelName?: string | null;
  }): Promise<{ channelId: string; channelName: string; url: string; degraded: boolean; notice?: string }>;
}

export interface DocumentationAdapter {
  readonly name: string;
  search(query: string, page?: number, pageSize?: number): Promise<{
    items: Array<{ title: string; path: string; snippet: string; score: number }>;
    total: number;
    page: number;
    pageSize: number;
  }>;
}

export interface FeedbackAdapter {
  readonly name: string;
  submitMissingFeature(input: {
    userId: string;
    title: string;
    userGoal: string;
    tool?: string;
    details?: string;
    error?: string;
  }): Promise<{ id: string; status: string; degraded: boolean; notice: string }>;
}

export interface GitReviewAdapter {
  readonly name: string;
  rerunReview(input: { repositoryId?: string; prIdentifier: string }): Promise<{
    runId: string;
    status: string;
    degraded: boolean;
    notice: string;
  }>;
}
