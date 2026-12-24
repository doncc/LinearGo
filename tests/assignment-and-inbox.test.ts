/**
 * 工单指派流转、活动摘要与收件箱实时归属单元测试（纯逻辑，覆盖前后端辅助模块）
 * 1. 后端 assignmentHelper：建单/改派/取消/重复无变化/自我操作、历史旧日志兼容、收件箱六态与跨团队隔离
 * 2. 后端 activityHelper：可选 userNames 参数向后兼容（不影响项目日志 3 参数调用）
 * 3. 前端 issueDisplayHelper：收件箱指派状态徽标映射与活动动态摘要兜底
 */
import { describe, expect, it } from 'vitest';
import {
  buildUserNameMap,
  computeInboxAssignmentMeta,
  formatAssigneeActivityDescription,
  pickUserDisplayName,
  planIssueAssignment,
  type BriefAssignee,
} from '../apps/server/src/services/assignmentHelper.js';
import { formatActivityLogDescription } from '../apps/server/src/services/activityHelper.js';
import {
  formatIssueActivitySummary,
  resolveInboxNotificationBadge,
} from '../apps/web/src/lib/issueDisplayHelper.js';

const U_ALICE = '11111111-1111-4111-8111-111111111111';
const U_BOB = '22222222-2222-4222-8222-222222222222';
const U_CAROL = '33333333-3333-4333-8333-333333333333';
const U_DAVE = '44444444-4444-4444-8444-444444444444';
const T_1 = '55555555-5555-4555-8555-555555555555';
const ISSUE_ID = '66666666-6666-4666-8666-666666666666';

const USER_NAMES = buildUserNameMap(
  new Map([
    [U_ALICE, { displayName: 'Alice', name: 'Alice', email: 'alice@example.com' }],
    [U_BOB, { displayName: 'Bob', name: 'Bob', email: 'bob@example.com' }],
    [U_CAROL, { displayName: 'Carol', name: 'Carol', email: 'carol@example.com' }],
    [U_DAVE, { displayName: '', name: 'Dave', email: 'dave@example.com' }],
  ])
);

const BRIEF_USERS = new Map<string, BriefAssignee>([
  [U_ALICE, { id: U_ALICE, name: 'Alice', displayName: 'Alice' }],
  [U_BOB, { id: U_BOB, name: 'Bob', displayName: 'Bob' }],
  [U_CAROL, { id: U_CAROL, name: 'Carol', displayName: 'Carol' }],
]);

describe('1. 指派变更规划与通知路由（assignmentHelper）', () => {
  it('pickUserDisplayName 按 displayName -> name -> email 降级', () => {
    expect(pickUserDisplayName({ displayName: ' 展示名 ', name: '用户名', email: 'a@b.c' })).toBe('展示名');
    expect(pickUserDisplayName({ displayName: '  ', name: '用户名', email: 'a@b.c' })).toBe('用户名');
    expect(pickUserDisplayName({ displayName: null, name: '', email: 'a@b.c' })).toBe('a@b.c');
    expect(pickUserDisplayName(null)).toBeNull();
  });

  it('建单场景：指派给他人时记录 assigneeId 并发通知；指派给自己时不发通知；未指派无变更', () => {
    const toOther = planIssueAssignment({
      mode: 'created',
      identifier: 'DEMO-101',
      title: '示例工单',
      actorId: U_DAVE,
      actorName: 'Dave',
      previousAssigneeId: null,
      nextAssigneeId: U_ALICE,
      userNames: USER_NAMES,
    });
    expect(toOther.changed).toBe(true);
    expect(toOther.activityChanges).toEqual({ assigneeId: U_ALICE });
    expect(toOther.notifications).toEqual([
      {
        userId: U_ALICE,
        type: 'issue_assigned',
        summary: '你被指派了工单 DEMO-101：示例工单',
      },
    ]);

    const toSelf = planIssueAssignment({
      mode: 'created',
      identifier: 'DEMO-101',
      title: '示例工单',
      actorId: U_DAVE,
      previousAssigneeId: null,
      nextAssigneeId: U_DAVE,
    });
    expect(toSelf.changed).toBe(true);
    expect(toSelf.activityChanges).toEqual({ assigneeId: U_DAVE });
    expect(toSelf.notifications).toEqual([]);

    const unassigned = planIssueAssignment({
      mode: 'created',
      identifier: 'DEMO-101',
      title: '示例工单',
      actorId: U_DAVE,
      previousAssigneeId: null,
      nextAssigneeId: null,
    });
    expect(unassigned).toEqual({ changed: false, activityChanges: {}, notifications: [] });
  });

  it('更新场景：未传或传入相同负责人时不产生噪声日志与通知', () => {
    expect(
      planIssueAssignment({
        mode: 'updated',
        identifier: 'DEMO-101',
        title: '示例工单',
        actorId: U_DAVE,
        assigneeProvided: false,
        previousAssigneeId: U_ALICE,
        nextAssigneeId: U_ALICE,
      })
    ).toEqual({ changed: false, activityChanges: {}, notifications: [] });

    expect(
      planIssueAssignment({
        mode: 'updated',
        identifier: 'DEMO-101',
        title: '示例工单',
        actorId: U_DAVE,
        assigneeProvided: true,
        previousAssigneeId: U_CAROL,
        nextAssigneeId: U_CAROL,
      })
    ).toEqual({ changed: false, activityChanges: {}, notifications: [] });

    expect(
      planIssueAssignment({
        mode: 'updated',
        identifier: 'DEMO-101',
        title: '示例工单',
        actorId: U_DAVE,
        assigneeProvided: true,
        previousAssigneeId: null,
        nextAssigneeId: null,
      })
    ).toEqual({ changed: false, activityChanges: {}, notifications: [] });
  });

  it('更新场景：他人将 A 改派给 B 时同时通知 B 与 A；A 自己转给 B 时仅通知 B', () => {
    const byThirdParty = planIssueAssignment({
      mode: 'updated',
      identifier: 'DEMO-101',
      title: '示例工单',
      actorId: U_DAVE,
      actorName: 'Dave',
      assigneeProvided: true,
      previousAssigneeId: U_ALICE,
      nextAssigneeId: U_BOB,
      userNames: USER_NAMES,
    });
    expect(byThirdParty.changed).toBe(true);
    expect(byThirdParty.activityChanges).toEqual({
      previousAssigneeId: U_ALICE,
      assigneeId: U_BOB,
    });
    expect(byThirdParty.notifications).toEqual([
      {
        userId: U_BOB,
        type: 'issue_assigned',
        summary: '工单 DEMO-101 已指派给你：示例工单',
      },
      {
        userId: U_ALICE,
        type: 'issue_reassigned_away',
        summary: '工单 DEMO-101 已由 Dave 转交给 Bob：示例工单',
      },
    ]);

    const bySelf = planIssueAssignment({
      mode: 'updated',
      identifier: 'DEMO-101',
      title: '示例工单',
      actorId: U_BOB,
      actorName: 'Bob',
      assigneeProvided: true,
      previousAssigneeId: U_BOB,
      nextAssigneeId: U_CAROL,
      userNames: USER_NAMES,
    });
    expect(bySelf.notifications).toEqual([
      {
        userId: U_CAROL,
        type: 'issue_assigned',
        summary: '工单 DEMO-101 已指派给你：示例工单',
      },
    ]);
  });

  it('更新场景：他人取消指派给原负责人发取消通知；原负责人自行取消不发通知', () => {
    const byOther = planIssueAssignment({
      mode: 'updated',
      identifier: 'DEMO-101',
      title: '示例工单',
      actorId: U_DAVE,
      actorName: 'Dave',
      assigneeProvided: true,
      previousAssigneeId: U_CAROL,
      nextAssigneeId: null,
      userNames: USER_NAMES,
    });
    expect(byOther.activityChanges).toEqual({
      previousAssigneeId: U_CAROL,
      assigneeId: null,
    });
    expect(byOther.notifications).toEqual([
      {
        userId: U_CAROL,
        type: 'issue_unassigned',
        summary: '工单 DEMO-101 已由 Dave 取消指派（原负责人为你）：示例工单',
      },
    ]);

    const bySelf = planIssueAssignment({
      mode: 'updated',
      identifier: 'DEMO-101',
      title: '示例工单',
      actorId: U_CAROL,
      actorName: 'Carol',
      assigneeProvided: true,
      previousAssigneeId: U_CAROL,
      nextAssigneeId: null,
      userNames: USER_NAMES,
    });
    expect(bySelf.notifications).toEqual([]);
  });
});

describe('2. 活动日志摘要格式化与历史兼容（assignmentHelper + activityHelper）', () => {
  it('覆盖建单带负责人、改派前后对比、混合字段更新与取消指派', () => {
    expect(
      formatAssigneeActivityDescription('工单 DEMO-101', 'created', { assigneeId: U_ALICE }, USER_NAMES)
    ).toBe('创建了工单 DEMO-101，并指派给 Alice');

    expect(
      formatAssigneeActivityDescription(
        '工单 DEMO-101',
        'updated',
        { previousAssigneeId: U_ALICE, assigneeId: U_BOB },
        USER_NAMES
      )
    ).toBe('将负责人从 Alice 改为 Bob');

    expect(
      formatAssigneeActivityDescription(
        '工单 DEMO-102',
        'updated',
        { stateId: 's1', previousAssigneeId: U_CAROL, assigneeId: U_BOB },
        USER_NAMES
      )
    ).toBe('将负责人从 Carol 改为 Bob，并更新了字段：stateId');

    expect(
      formatAssigneeActivityDescription(
        '工单 DEMO-101',
        'updated',
        { previousAssigneeId: U_BOB, assigneeId: null },
        USER_NAMES
      )
    ).toBe('取消了负责人 Bob');
  });

  it('兼容存量无 previousAssigneeId 的旧日志与停用缺失成员名，不露出裸 UUID', () => {
    expect(
      formatAssigneeActivityDescription('工单 DEMO-101', 'updated', { assigneeId: U_BOB }, USER_NAMES)
    ).toBe('将负责人指派为 Bob');

    expect(
      formatAssigneeActivityDescription(
        '工单 DEMO-101',
        'updated',
        { previousAssigneeId: 'deleted-user-1', assigneeId: 'deleted-user-2' },
        USER_NAMES
      )
    ).toBe('将负责人从 原负责人 改为 成员');
  });

  it('formatActivityLogDescription 保持 3 参数向后兼容（项目活动日志不受影响）', () => {
    expect(formatActivityLogDescription('项目「测试」', 'updated', { name: '新名称' })).toBe(
      '更新了项目「测试」字段：name'
    );
    expect(
      formatActivityLogDescription(
        '工单 DEMO-101',
        'updated',
        { previousAssigneeId: U_ALICE, assigneeId: U_CAROL },
        { userNames: USER_NAMES }
      )
    ).toBe('将负责人从 Alice 改为 Carol');
  });
});

describe('3. 收件箱实时归属六态与权限隔离（assignmentHelper）', () => {
  const baseIssue = {
    id: ISSUE_ID,
    identifier: 'DEMO-101',
    teamId: T_1,
    assigneeId: U_CAROL,
    trashedAt: null,
  };

  it('正确计算 current / reassigned / unassigned / trashed / missing / unavailable', () => {
    expect(
      computeInboxAssignmentMeta({
        recipientUserId: U_CAROL,
        issue: baseIssue,
        canAccess: true,
        assigneesById: BRIEF_USERS,
      })
    ).toEqual({
      assignmentStatus: 'current',
      currentAssignee: BRIEF_USERS.get(U_CAROL),
      issueIdentifier: 'DEMO-101',
    });

    expect(
      computeInboxAssignmentMeta({
        recipientUserId: U_ALICE,
        issue: baseIssue,
        canAccess: true,
        assigneesById: BRIEF_USERS,
      })
    ).toEqual({
      assignmentStatus: 'reassigned',
      currentAssignee: BRIEF_USERS.get(U_CAROL),
      issueIdentifier: 'DEMO-101',
    });

    expect(
      computeInboxAssignmentMeta({
        recipientUserId: U_ALICE,
        issue: { ...baseIssue, assigneeId: null },
        canAccess: true,
        assigneesById: BRIEF_USERS,
      })
    ).toEqual({
      assignmentStatus: 'unassigned',
      currentAssignee: null,
      issueIdentifier: 'DEMO-101',
    });

    expect(
      computeInboxAssignmentMeta({
        recipientUserId: U_ALICE,
        issue: { ...baseIssue, trashedAt: new Date() },
        canAccess: true,
        assigneesById: BRIEF_USERS,
      })
    ).toEqual({
      assignmentStatus: 'trashed',
      currentAssignee: null,
      issueIdentifier: 'DEMO-101',
    });

    expect(
      computeInboxAssignmentMeta({
        recipientUserId: U_ALICE,
        issue: undefined,
        canAccess: false,
        assigneesById: BRIEF_USERS,
      })
    ).toEqual({
      assignmentStatus: 'missing',
      currentAssignee: null,
    });

    // 跨团队无权限时绝不透出当前负责人姓名与工单编号
    expect(
      computeInboxAssignmentMeta({
        recipientUserId: U_ALICE,
        issue: baseIssue,
        canAccess: false,
        assigneesById: BRIEF_USERS,
      })
    ).toEqual({
      assignmentStatus: 'unavailable',
      currentAssignee: null,
    });
  });
});

describe('4. 前端收件箱徽标与活动动态兜底（issueDisplayHelper）', () => {
  it('resolveInboxNotificationBadge 覆盖全部通知类型与六种状态', () => {
    expect(resolveInboxNotificationBadge({ type: 'issue_reassigned_away' })).toEqual({
      label: '已转出',
      tone: 'muted',
    });
    expect(resolveInboxNotificationBadge({ type: 'issue_unassigned' })).toEqual({
      label: '已取消指派',
      tone: 'muted',
    });
    expect(resolveInboxNotificationBadge({ type: 'issue_assigned', assignmentStatus: 'current' })).toEqual({
      label: '当前由你负责',
      tone: 'active',
    });
    expect(
      resolveInboxNotificationBadge({
        type: 'issue_assigned',
        assignmentStatus: 'reassigned',
        currentAssignee: { name: 'Carol', displayName: 'Carol' },
      })
    ).toEqual({
      label: '已转交 · 当前：Carol',
      tone: 'muted',
    });
    expect(
      resolveInboxNotificationBadge({
        type: 'issue_assigned',
        assignmentStatus: 'reassigned',
        currentAssignee: null,
      })
    ).toEqual({
      label: '已转交 · 当前：其他成员',
      tone: 'muted',
    });
    expect(resolveInboxNotificationBadge({ type: 'issue_assigned', assignmentStatus: 'trashed' })).toEqual({
      label: '已在回收站',
      tone: 'warning',
    });
    expect(resolveInboxNotificationBadge({ type: 'issue_assigned', assignmentStatus: 'missing' })).toEqual({
      label: '工单已移除',
      tone: 'warning',
    });
    expect(resolveInboxNotificationBadge({ type: 'issue_assigned', assignmentStatus: 'unavailable' })).toEqual({
      label: '状态不可见',
      tone: 'muted',
    });
    expect(resolveInboxNotificationBadge({ type: 'other_event' })).toBeNull();
  });

  it('formatIssueActivitySummary 优先使用服务端 description，缺省时按中文兜底', () => {
    expect(
      formatIssueActivitySummary({
        action: 'updated',
        description: '将负责人从 Alice 改为 Carol',
        changes: { previousAssigneeId: U_ALICE, assigneeId: U_CAROL },
      })
    ).toBe('将负责人从 Alice 改为 Carol');

    expect(formatIssueActivitySummary({ action: 'created' })).toBe('创建了工单');
    expect(formatIssueActivitySummary({ action: 'updated', changes: { title: 'x' } })).toBe(
      '更新了字段：title'
    );
    expect(formatIssueActivitySummary({ action: 'comment_added' })).toBe('新增了评论');
  });
});
