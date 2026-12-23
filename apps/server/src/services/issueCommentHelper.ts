/**
 * 评论目标与工单标签变更纯辅助模块（无数据库依赖，供单元测试直接覆盖）
 * 1. parseCommentTarget：优先解析官方 MCP 契约的 target 结构，同时向后兼容旧平铺参数与大小写归一化
 * 2. parseLabelMutations：严格区分增删增量操作数组与全量替换数组，杜绝混传或非法入参误清空存量标签
 * 3. computeLabelDiff / computeReplaceLabelDiff：顺序计算净新增与净移除标签集合，供事务精准落库与活动日志记录
 */
import { unwrapRef } from '@lineargo/domain';
import { HttpError } from './context.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CommentEntityType = 'Issue' | 'Project' | 'ProjectUpdate' | 'Document' | 'ProjectMilestone' | 'Team';

const SUPPORTED_TYPE_MAP = new Map<string, CommentEntityType>([
  ['issue', 'Issue'],
  ['project', 'Project'],
  ['projectupdate', 'ProjectUpdate'],
  ['document', 'Document'],
  ['projectmilestone', 'ProjectMilestone'],
  ['team', 'Team'],
]);

const DEFERRED_TYPE_MAP = new Map<string, string>([
  ['initiative', 'Initiative'],
  ['initiativeupdate', 'InitiativeUpdate'],
  ['post', 'Post'],
  ['pullrequest', 'PullRequest'],
  ['pullrequestcomment', 'PullRequestComment'],
]);

export type ParsedCommentTarget =
  | {
      kind: 'entity';
      entityType: CommentEntityType;
      ref: unknown;
      parentId: string | null;
      hasAnchor: boolean;
    }
  | {
      kind: 'reply';
      commentId: string;
      hasAnchor: boolean;
    }
  | {
      kind: 'parent_lookup';
      parentId: string;
    };

export type LabelDeltaOp = {
  op: 'add' | 'remove';
  refs: unknown[];
};

export type ParsedLabelMutation =
  | {
      mode: 'delta';
      ops: LabelDeltaOp[];
    }
  | {
      mode: 'replace';
      refs: unknown[];
    };

export interface LabelDiffResult {
  beforeIds: string[];
  afterIds: string[];
  addedIds: string[];
  removedIds: string[];
}

export function isUuidString(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeCommentEntityType(
  rawType: unknown
): { kind: 'entity'; entityType: CommentEntityType } | { kind: 'comment' } | { kind: 'deferred'; name: string } | { kind: 'unknown'; raw: string } {
  const raw = typeof rawType === 'string' ? rawType.trim() : '';
  const key = raw.toLowerCase();
  if (key === 'comment') return { kind: 'comment' };
  const supported = SUPPORTED_TYPE_MAP.get(key);
  if (supported) return { kind: 'entity', entityType: supported };
  const deferred = DEFERRED_TYPE_MAP.get(key);
  if (deferred) return { kind: 'deferred', name: deferred };
  return { kind: 'unknown', raw };
}

function normalizeOptionalParentId(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (!isUuidString(raw)) {
    throw new HttpError(400, 'parentId 必须是有效的 UUID');
  }
  return raw.trim();
}

function requireUuidId(raw: unknown, label: string): string {
  const id = unwrapRef(raw)?.id;
  if (!id || !isUuidString(id)) {
    throw new HttpError(400, `${label} 的 id 必须是有效的 UUID`);
  }
  return id.trim();
}

/**
 * 解析评论挂载目标：
 * - 优先按官方契约读取 target（支持 Issue/Project/ProjectUpdate/Document/ProjectMilestone/Comment 及大小写归一化）
 * - 对本地未建表的延后实体（Initiative/InitiativeUpdate/Post/PullRequest/PullRequestComment）明确返回 400
 * - 未传 target 时保持对旧参数（issue/issueId/project/projectId/entity/parentId）的完全兼容
 */
export function parseCommentTarget(input: Record<string, unknown>): ParsedCommentTarget | null {
  const explicitParentId = normalizeOptionalParentId(input.parentId);

  if (input.target !== undefined) {
    if (!isPlainObject(input.target)) {
      throw new HttpError(400, '评论挂载目标 target 必须是对象');
    }
    const target = input.target;
    const hasAnchor = target.anchor !== undefined && target.anchor !== null;
    const normalized = normalizeCommentEntityType(target.type);
    if (normalized.kind === 'deferred') {
      throw new HttpError(400, `当前版本暂不支持在 ${normalized.name} 上发表评论`);
    }
    if (normalized.kind === 'unknown') {
      throw new HttpError(400, `不支持的评论挂载目标类型: ${normalized.raw || '(空)'}`);
    }
    if (normalized.kind === 'comment') {
      return {
        kind: 'reply',
        commentId: requireUuidId(target.id, '评论回复目标'),
        hasAnchor,
      };
    }
    if (target.id === undefined || target.id === null || (typeof target.id === 'string' && !target.id.trim())) {
      throw new HttpError(400, '请指定评论挂载目标的 id');
    }
    // Issue 与 Project 兼容 UUID 与短编号/别名；其余实体必须为有效 UUID 避免数据库类型错误
    const ref =
      normalized.entityType === 'Issue' || normalized.entityType === 'Project'
        ? target.id
        : requireUuidId(target.id, normalized.entityType);
    return {
      kind: 'entity',
      entityType: normalized.entityType,
      ref,
      parentId: explicitParentId,
      hasAnchor,
    };
  }

  // 旧平铺参数兼容分支
  if (input.issue || input.issueId) {
    return {
      kind: 'entity',
      entityType: 'Issue',
      ref: input.issue || input.issueId,
      parentId: explicitParentId,
      hasAnchor: false,
    };
  }
  if (input.project || input.projectId) {
    return {
      kind: 'entity',
      entityType: 'Project',
      ref: input.project || input.projectId,
      parentId: explicitParentId,
      hasAnchor: false,
    };
  }
  if (input.entity && isPlainObject(input.entity)) {
    const ref = unwrapRef(input.entity);
    const normalized = normalizeCommentEntityType(ref?.type || 'Issue');
    if (normalized.kind === 'deferred') {
      throw new HttpError(400, `当前版本暂不支持在 ${normalized.name} 上发表评论`);
    }
    if (normalized.kind === 'unknown') {
      throw new HttpError(400, `不支持的评论挂载目标类型: ${normalized.raw || '(空)'}`);
    }
    if (normalized.kind === 'comment') {
      return {
        kind: 'reply',
        commentId: requireUuidId(ref?.id ?? input.entity, '评论回复目标'),
        hasAnchor: false,
      };
    }
    const resolvedRef =
      normalized.entityType === 'Issue' || normalized.entityType === 'Project'
        ? ref?.id || input.entity
        : requireUuidId(ref?.id ?? input.entity, normalized.entityType);
    return {
      kind: 'entity',
      entityType: normalized.entityType,
      ref: resolvedRef,
      parentId: explicitParentId,
      hasAnchor: false,
    };
  }
  if (explicitParentId) {
    return {
      kind: 'parent_lookup',
      parentId: explicitParentId,
    };
  }
  return null;
}

function isLabelDeltaCandidate(item: unknown): boolean {
  if (!isPlainObject(item)) return false;
  if ('ids' in item || 'labels' in item) return true;
  if (item.type === 'add' || item.type === 'remove') return true;
  if (typeof item.type === 'string' && !('id' in item) && !('name' in item)) return true;
  return false;
}

/**
 * 解析 UpdateIssue / BulkUpdateIssue 的 labels 参数：
 * - 全部元素为增量操作时返回 delta 模式（支持 ids 与 labels 两种契约形态）
 * - 全部元素为普通引用（或空数组）时返回 replace 模式
 * - 混传、非数组或非法增量结构一律抛 400，避免误清空工单原有标签
 */
export function parseLabelMutations(raw: unknown): ParsedLabelMutation {
  if (!Array.isArray(raw)) {
    throw new HttpError(400, 'labels 参数必须是数组');
  }
  if (raw.length === 0) {
    return { mode: 'replace', refs: [] };
  }

  let deltaCount = 0;
  for (const item of raw) {
    if (isLabelDeltaCandidate(item)) deltaCount++;
  }
  if (deltaCount === 0) {
    return { mode: 'replace', refs: raw };
  }
  if (deltaCount !== raw.length) {
    throw new HttpError(400, 'labels 参数不支持混合增量操作与全量列表');
  }

  const ops: LabelDeltaOp[] = [];
  for (const item of raw) {
    const obj = item as Record<string, unknown>;
    if (obj.type !== 'add' && obj.type !== 'remove') {
      throw new HttpError(400, `不支持的 labels 操作类型: ${String(obj.type)}`);
    }
    const hasIds = 'ids' in obj;
    const hasLabels = 'labels' in obj;
    if (!hasIds && !hasLabels) {
      throw new HttpError(400, 'labels 增量操作必须提供非空的 ids 或 labels 数组');
    }
    const refs: unknown[] = [];
    if (hasIds) {
      if (!Array.isArray(obj.ids) || obj.ids.length === 0) {
        throw new HttpError(400, 'labels 增量操作的 ids 必须是非空数组');
      }
      refs.push(...obj.ids);
    }
    if (hasLabels) {
      if (!Array.isArray(obj.labels) || obj.labels.length === 0) {
        throw new HttpError(400, 'labels 增量操作的 labels 必须是非空数组');
      }
      refs.push(...obj.labels);
    }
    ops.push({ op: obj.type, refs });
  }
  return { mode: 'delta', ops };
}

/**
 * 按顺序执行已解析的标签增删操作，返回净新增与净移除集合。
 */
export function computeLabelDiff(
  currentIds: Iterable<string>,
  steps: Array<{ op: 'add' | 'remove'; resolvedIds: string[] }>
): LabelDiffResult {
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
 * 计算全量替换模式下的净新增与净移除标签集合。
 */
export function computeReplaceLabelDiff(
  currentIds: Iterable<string>,
  targetIds: Iterable<string>
): LabelDiffResult {
  const before = new Set(currentIds);
  const next = new Set(targetIds);
  return {
    beforeIds: [...before],
    afterIds: [...next],
    addedIds: [...next].filter((id) => !before.has(id)),
    removedIds: [...before].filter((id) => !next.has(id)),
  };
}
