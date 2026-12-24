/**
 * 工单指派流转、活动摘要与收件箱实时归属纯辅助模块（无数据库依赖，供服务端与单测共用）
 * 统一收敛：
 * - 建单 / 改派 / 取消指派时的变更判定、日志字段构造与通知规划
 * - 含历史旧日志兼容的负责人活动摘要格式化
 * - 收件箱指派通知在读取时刻的实时归属状态计算（受团队访问控制约束）
 */

export type AssignmentNotificationType =
  | 'issue_assigned'
  | 'issue_reassigned_away'
  | 'issue_unassigned';

export type InboxAssignmentStatus =
  | 'current'
  | 'reassigned'
  | 'unassigned'
  | 'trashed'
  | 'missing'
  | 'unavailable';

export interface UserNameLike {
  displayName?: string | null;
  name?: string | null;
  email?: string | null;
}

export interface BriefAssignee {
  id: string;
  name: string;
  displayName: string | null;
}

export interface PlannedAssignmentNotification {
  userId: string;
  type: AssignmentNotificationType;
  summary: string;
}

export interface AssignmentPlan {
  changed: boolean;
  activityChanges: Record<string, unknown>;
  notifications: PlannedAssignmentNotification[];
}

export interface InboxIssueSnapshot {
  id: string;
  identifier: string;
  teamId: string;
  assigneeId: string | null;
  trashedAt: Date | string | null;
}

export interface InboxAssignmentMeta {
  assignmentStatus: InboxAssignmentStatus;
  currentAssignee: BriefAssignee | null;
  issueIdentifier?: string;
}

/**
 * 选取成员对外可读名称：优先 displayName，其次 name，最后 email。
 */
export function pickUserDisplayName(user?: UserNameLike | null): string | null {
  if (!user) return null;
  const display = typeof user.displayName === 'string' ? user.displayName.trim() : '';
  if (display) return display;
  const name = typeof user.name === 'string' ? user.name.trim() : '';
  if (name) return name;
  const email = typeof user.email === 'string' ? user.email.trim() : '';
  return email || null;
}

/**
 * 由成员映射构造 ID -> 可读名称 查找表。
 */
export function buildUserNameMap(
  usersById: Map<string, UserNameLike>
): Map<string, string> {
  const result = new Map<string, string>();
  for (const [id, user] of usersById.entries()) {
    const label = pickUserDisplayName(user);
    if (label) result.set(id, label);
  }
  return result;
}

function resolveName(
  userNames: Map<string, string> | undefined,
  userId: string | null | undefined,
  fallback: string
): string {
  if (!userId) return fallback;
  return userNames?.get(userId) || fallback;
}

/**
 * 规划工单建单或更新时的负责人变更日志字段与待发送通知列表。
 * 跳过“操作人等于接收人”的自我通知；更新时若负责人未实际变化则不产生日志或通知。
 */
export function planIssueAssignment(input: {
  mode: 'created' | 'updated';
  identifier: string;
  title: string;
  actorId: string;
  actorName?: string | null;
  assigneeProvided?: boolean;
  previousAssigneeId: string | null;
  nextAssigneeId: string | null;
  userNames?: Map<string, string>;
}): AssignmentPlan {
  const {
    mode,
    identifier,
    title,
    actorId,
    actorName,
    assigneeProvided = true,
    previousAssigneeId,
    nextAssigneeId,
    userNames,
  } = input;

  if (mode === 'created') {
    if (!nextAssigneeId) {
      return { changed: false, activityChanges: {}, notifications: [] };
    }
    const notifications: PlannedAssignmentNotification[] =
      nextAssigneeId !== actorId
        ? [
            {
              userId: nextAssigneeId,
              type: 'issue_assigned',
              summary: `你被指派了工单 ${identifier}：${title}`,
            },
          ]
        : [];
    return {
      changed: true,
      activityChanges: { assigneeId: nextAssigneeId },
      notifications,
    };
  }

  // 更新场景：未传 assignee 或解析结果与原负责人完全一致时，视为无变化
  if (!assigneeProvided || nextAssigneeId === previousAssigneeId) {
    return { changed: false, activityChanges: {}, notifications: [] };
  }

  const notifications: PlannedAssignmentNotification[] = [];
  if (nextAssigneeId && nextAssigneeId !== actorId) {
    notifications.push({
      userId: nextAssigneeId,
      type: 'issue_assigned',
      summary: `工单 ${identifier} 已指派给你：${title}`,
    });
  }

  if (previousAssigneeId && previousAssigneeId !== actorId) {
    const cleanActor = actorName?.trim() || '';
    const byActor = cleanActor ? `由 ${cleanActor} ` : '';
    if (nextAssigneeId) {
      const nextName = resolveName(userNames, nextAssigneeId, '其他成员');
      notifications.push({
        userId: previousAssigneeId,
        type: 'issue_reassigned_away',
        summary: `工单 ${identifier} 已${byActor}转交给 ${nextName}：${title}`,
      });
    } else {
      notifications.push({
        userId: previousAssigneeId,
        type: 'issue_unassigned',
        summary: `工单 ${identifier} 已${byActor}取消指派（原负责人为你）：${title}`,
      });
    }
  }

  return {
    changed: true,
    activityChanges: {
      previousAssigneeId: previousAssigneeId ?? null,
      assigneeId: nextAssigneeId ?? null,
    },
    notifications,
  };
}

/**
 * 生成包含负责人流转明细的中文活动描述。
 * - 若日志不含负责人变更，返回 null，交由通用格式化逻辑处理。
 * - 对缺少 previousAssigneeId 的存量历史日志，诚实输出“将负责人指派为 某人”，不编造旧值。
 */
export function formatAssigneeActivityDescription(
  entityLabel: string,
  action: string,
  changes?: Record<string, unknown> | null,
  userNames?: Map<string, string>
): string | null {
  if (!changes) return null;

  if (action === 'created') {
    const nextId = typeof changes.assigneeId === 'string' && changes.assigneeId ? changes.assigneeId : null;
    if (!nextId) return null;
    const nextName = resolveName(userNames, nextId, '成员');
    return `创建了${entityLabel}，并指派给 ${nextName}`;
  }

  if (action !== 'updated') return null;

  const hasNext = Object.prototype.hasOwnProperty.call(changes, 'assigneeId');
  const hasPrev = Object.prototype.hasOwnProperty.call(changes, 'previousAssigneeId');
  if (!hasNext && !hasPrev) return null;

  const prevId =
    typeof changes.previousAssigneeId === 'string' && changes.previousAssigneeId
      ? changes.previousAssigneeId
      : null;
  const nextId =
    typeof changes.assigneeId === 'string' && changes.assigneeId ? changes.assigneeId : null;

  let clause: string;
  if (hasPrev) {
    if (prevId && nextId) {
      clause = `将负责人从 ${resolveName(userNames, prevId, '原负责人')} 改为 ${resolveName(userNames, nextId, '成员')}`;
    } else if (!prevId && nextId) {
      clause = `将负责人指派为 ${resolveName(userNames, nextId, '成员')}`;
    } else if (prevId && !nextId) {
      clause = `取消了负责人 ${resolveName(userNames, prevId, '原负责人')}`;
    } else {
      clause = '更新了负责人';
    }
  } else {
    clause = nextId ? `将负责人指派为 ${resolveName(userNames, nextId, '成员')}` : '取消了负责人';
  }

  const otherKeys = Object.keys(changes).filter((k) => k !== 'assigneeId' && k !== 'previousAssigneeId');
  if (otherKeys.length === 0) return clause;
  return `${clause}，并更新了字段：${otherKeys.join('、')}`;
}

/**
 * 计算收件箱指派通知（type = issue_assigned）在当前读取时刻的实时归属状态。
 * 权限不可见或工单缺失/进回收站时，不透出当前负责人信息，防止跨团队泄漏。
 */
export function computeInboxAssignmentMeta(input: {
  recipientUserId: string;
  issue: InboxIssueSnapshot | undefined;
  canAccess: boolean;
  assigneesById: Map<string, BriefAssignee>;
}): InboxAssignmentMeta {
  const { recipientUserId, issue, canAccess, assigneesById } = input;
  if (!issue) {
    return { assignmentStatus: 'missing', currentAssignee: null };
  }
  if (!canAccess) {
    return { assignmentStatus: 'unavailable', currentAssignee: null };
  }
  if (issue.trashedAt) {
    return {
      assignmentStatus: 'trashed',
      currentAssignee: null,
      issueIdentifier: issue.identifier,
    };
  }
  if (!issue.assigneeId) {
    return {
      assignmentStatus: 'unassigned',
      currentAssignee: null,
      issueIdentifier: issue.identifier,
    };
  }
  const currentAssignee = assigneesById.get(issue.assigneeId) || null;
  if (issue.assigneeId === recipientUserId) {
    return {
      assignmentStatus: 'current',
      currentAssignee,
      issueIdentifier: issue.identifier,
    };
  }
  return {
    assignmentStatus: 'reassigned',
    currentAssignee,
    issueIdentifier: issue.identifier,
  };
}
