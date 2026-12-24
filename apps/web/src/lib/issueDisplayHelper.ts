/**
 * 工单列表标签与详情抽屉评论线程纯辅助模块（无 DOM / React 依赖，供前端与单测共用）
 */

export interface BasicLabel {
  id: string;
  name: string;
  color: string;
  teamId?: string | null;
  isGroup?: boolean;
  retiredAt?: string | null;
}

export interface BasicComment {
  id: string;
  parentId?: string | null;
  createdAt: string;
  author?: { name?: string | null } | null;
}

export interface VisibleLabelsResult<T extends BasicLabel> {
  visible: T[];
  overflow: T[];
  overflowCount: number;
  overflowTitle: string;
}

export interface ThreadedCommentNode<T extends BasicComment> {
  comment: T;
  depth: number;
  replyToName: string | null;
  parentMissing: boolean;
}

/**
 * 列表行标签裁剪：保留前 max 个标签，其余折叠为 +N 角标与悬停名称列表。
 */
export function splitVisibleLabels<T extends BasicLabel>(
  labels: T[],
  max = 2
): VisibleLabelsResult<T> {
  const safeMax = Math.max(0, max);
  const visible = labels.slice(0, safeMax);
  const overflow = labels.slice(safeMax);
  return {
    visible,
    overflow,
    overflowCount: overflow.length,
    overflowTitle: overflow.map((l) => l.name).join('、'),
  };
}

/**
 * 筛选当前工单可选的标签：排除已停用与分组标签，仅保留工作区全局标签或同团队标签。
 */
export function filterSelectableIssueLabels<T extends BasicLabel>(
  allLabels: T[],
  teamId?: string | null
): T[] {
  return allLabels.filter((l) => {
    if (l.retiredAt || l.isGroup) return false;
    if (!l.teamId) return true;
    return Boolean(teamId && l.teamId === teamId);
  });
}

/**
 * 将扁平评论列表组装为有序线程展示列表：
 * - 顶级评论 depth = 0
 * - 回复归到父评论下方并标注“回复 某人”，视觉缩进深度最高限制为 2 层避免窄屏挤压
 * - 若父评论已被软删除（找不到对应记录），按顶级展示并标记 parentMissing
 * - 内置环保护，防止异常自引用数据导致无限递归
 */
export function buildCommentThread<T extends BasicComment>(
  comments: T[]
): ThreadedCommentNode<T>[] {
  const byId = new Map<string, T>();
  for (const c of comments) {
    byId.set(c.id, c);
  }

  const childrenMap = new Map<string, T[]>();
  const roots: Array<{ comment: T; parentMissing: boolean }> = [];

  for (const c of comments) {
    const pid = c.parentId || null;
    if (!pid) {
      roots.push({ comment: c, parentMissing: false });
      continue;
    }
    if (pid === c.id || !byId.has(pid)) {
      roots.push({ comment: c, parentMissing: pid !== c.id });
      continue;
    }
    const list = childrenMap.get(pid) || [];
    list.push(c);
    childrenMap.set(pid, list);
  }

  const ordered: ThreadedCommentNode<T>[] = [];
  const visited = new Set<string>();

  const walk = (comment: T, depth: number, replyToName: string | null, parentMissing: boolean) => {
    if (visited.has(comment.id)) return;
    visited.add(comment.id);
    ordered.push({
      comment,
      depth: Math.min(depth, 2),
      replyToName,
      parentMissing,
    });
    const children = childrenMap.get(comment.id) || [];
    const authorLabel = comment.author?.name?.trim() || '成员';
    for (const child of children) {
      walk(child, depth + 1, authorLabel, false);
    }
  };

  for (const r of roots) {
    walk(r.comment, 0, null, r.parentMissing);
  }
  // 兜底处理潜在环状数据中的未访问节点，避免评论静默丢失
  for (const c of comments) {
    if (!visited.has(c.id)) {
      walk(c, 0, null, true);
    }
  }
  return ordered;
}

export type InboxAssignmentStatus =
  | 'current'
  | 'reassigned'
  | 'unassigned'
  | 'trashed'
  | 'missing'
  | 'unavailable';

export interface InboxBadgeInfo {
  label: string;
  tone: 'active' | 'muted' | 'warning';
}

export interface ActivityDisplayInput {
  action: string;
  description?: string | null;
  changes?: Record<string, unknown> | null;
}

/**
 * 解析收件箱工单指派通知的实时状态徽标。
 * 非指派状态（如转出通知、取消指派通知）返回对应静态徽标；未知类型返回 null。
 */
export function resolveInboxNotificationBadge(note: {
  type?: string | null;
  assignmentStatus?: InboxAssignmentStatus | null;
  currentAssignee?: { displayName?: string | null; name?: string | null } | null;
}): InboxBadgeInfo | null {
  if (note.type === 'issue_reassigned_away') {
    return { label: '已转出', tone: 'muted' };
  }
  if (note.type === 'issue_unassigned') {
    return { label: '已取消指派', tone: 'muted' };
  }
  if (note.type !== 'issue_assigned') {
    return null;
  }

  switch (note.assignmentStatus) {
    case 'current':
      return { label: '当前由你负责', tone: 'active' };
    case 'reassigned': {
      const name = note.currentAssignee?.displayName?.trim() || note.currentAssignee?.name?.trim() || '其他成员';
      return { label: `已转交 · 当前：${name}`, tone: 'muted' };
    }
    case 'unassigned':
      return { label: '已取消指派', tone: 'muted' };
    case 'trashed':
      return { label: '已在回收站', tone: 'warning' };
    case 'missing':
      return { label: '工单已移除', tone: 'warning' };
    case 'unavailable':
      return { label: '状态不可见', tone: 'muted' };
    default:
      return null;
  }
}

/**
 * 获取工单变更动态的可读中文摘要：
 * - 优先使用服务端已解析成员姓名的 description
 * - 若为旧响应缺少 description，按 action 与变更键兜底为简洁中文
 */
export function formatIssueActivitySummary(entry: ActivityDisplayInput): string {
  const desc = typeof entry.description === 'string' ? entry.description.trim() : '';
  if (desc) return desc;

  const keys = entry.changes ? Object.keys(entry.changes) : [];
  switch (entry.action) {
    case 'created':
      return '创建了工单';
    case 'trashed':
      return '将工单移入回收站';
    case 'restored':
      return '从回收站恢复了工单';
    case 'comment_added':
      return '新增了评论';
    case 'updated':
      return keys.length > 0 ? `更新了字段：${keys.join('、')}` : '更新了工单';
    default:
      return keys.length > 0 ? `${entry.action}：${keys.join('、')}` : entry.action;
  }
}
