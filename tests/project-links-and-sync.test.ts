/**
 * 项目与工单关联修复单元测试（纯逻辑，覆盖前后端辅助模块）
 * 1. 后端 projectRelationHelper：项目关联团队/成员引用解析、主负责团队回退、团队/项目视图筛选校验
 * 2. 前端 projectDisplayHelper：SSE 元数据刷新判定、项目工单统计与筛选辅助
 */
import { describe, expect, it } from 'vitest';
import {
  applyProjectTeamMutations,
  buildProjectSortComparator,
  isValidUuid,
  normalizeIssueViewFilter,
  normalizeProjectViewFilter,
  parseProjectTeamMutations,
  resolveNextLeadTeamId,
} from '../apps/server/src/services/projectRelationHelper.js';
import {
  buildProjectIssueSummary,
  shouldReloadMetaForEvent,
} from '../apps/web/src/lib/projectDisplayHelper.js';

const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';
const T3 = '33333333-3333-4333-8333-333333333333';
const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const M1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const L1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('1. 项目团队关联变更解析与计算（projectRelationHelper）', () => {
  it('isValidUuid 仅接受标准 UUID', () => {
    expect(isValidUuid(T1)).toBe(true);
    expect(isValidUuid('not-a-uuid')).toBe(false);
    expect(isValidUuid('')).toBe(false);
    expect(isValidUuid(null)).toBe(false);
  });

  it('parseProjectTeamMutations 严格区分增量增删与全量数组，并拒绝混传或非法输入', () => {
    expect(
      parseProjectTeamMutations([
        { type: 'add', ids: [T2] },
        { type: 'remove', ids: [T1] },
      ])
    ).toEqual({
      mode: 'delta',
      ops: [
        { op: 'add', refs: [T2] },
        { op: 'remove', refs: [T1] },
      ],
    });

    expect(parseProjectTeamMutations([{ id: T1 }, { key: 'DEMO' }])).toEqual({
      mode: 'replace',
      refs: [{ id: T1 }, { key: 'DEMO' }],
    });

    expect(parseProjectTeamMutations([])).toEqual({ mode: 'replace', refs: [] });
    expect(() => parseProjectTeamMutations([{ type: 'add', ids: [T1] }, { id: T2 }])).toThrow('混合');
    expect(() => parseProjectTeamMutations([{ type: 'replace', ids: [T1] }])).toThrow('不支持');
    expect(() => parseProjectTeamMutations([{ type: 'add', ids: [] }])).toThrow('非空');
    expect(() => parseProjectTeamMutations('DEMO')).toThrow('数组');
  });

  it('applyProjectTeamMutations 与 resolveNextLeadTeamId 正确计算净增删与主负责团队回退', () => {
    const diff = applyProjectTeamMutations([T1, T2], [
      { op: 'remove', resolvedIds: [T2] },
      { op: 'add', resolvedIds: [T3] },
    ]);
    expect(diff).toEqual({
      beforeIds: [T1, T2],
      afterIds: [T1, T3],
      addedIds: [T3],
      removedIds: [T2],
    });

    // 原主负责团队 T2 被移除时自动回退到剩余团队第一个，杜绝悬挂权限
    expect(
      resolveNextLeadTeamId({
        currentLeadTeamId: T2,
        explicitLeadTeamId: undefined,
        nextTeamIds: diff.afterIds,
      })
    ).toEqual({ leadTeamId: T1, finalTeamIds: [T1, T3] });

    // 显式指定新主负责团队且尚不在列表中时，自动加入关联团队（对齐官方契约）
    expect(
      resolveNextLeadTeamId({
        currentLeadTeamId: T1,
        explicitLeadTeamId: T2,
        nextTeamIds: [T1],
      })
    ).toEqual({ leadTeamId: T2, finalTeamIds: [T1, T2] });

    // 显式传 null 清空主负责团队
    expect(
      resolveNextLeadTeamId({
        currentLeadTeamId: T1,
        explicitLeadTeamId: null,
        nextTeamIds: [T1, T3],
      })
    ).toEqual({ leadTeamId: null, finalTeamIds: [T1, T3] });

    // 全部移除且未显式指定时回退为 null
    expect(
      resolveNextLeadTeamId({
        currentLeadTeamId: T1,
        explicitLeadTeamId: undefined,
        nextTeamIds: [],
      })
    ).toEqual({ leadTeamId: null, finalTeamIds: [] });
  });
});

describe('2. 项目与工单视图筛选及排序（projectRelationHelper）', () => {
  it('normalizeProjectViewFilter 正确解析 All/Team/ProjectLabel 与非法 ID', () => {
    expect(normalizeProjectViewFilter(undefined)).toEqual({ kind: 'all' });
    expect(normalizeProjectViewFilter({ type: 'All' })).toEqual({ kind: 'all' });
    expect(normalizeProjectViewFilter({ type: 'Team', teamId: T1 })).toEqual({ kind: 'team', teamId: T1 });
    expect(normalizeProjectViewFilter({ type: 'Team', teamId: 'bad' })).toEqual({ kind: 'empty' });
    expect(normalizeProjectViewFilter({ type: 'ProjectLabel', projectLabelId: L1 })).toEqual({
      kind: 'label',
      labelId: L1,
    });
    expect(normalizeProjectViewFilter({ type: 'ProjectLabel', projectLabelId: 'bad' })).toEqual({ kind: 'empty' });
  });

  it('normalizeIssueViewFilter 正确解析 ProjectMilestone 与现有视图', () => {
    expect(normalizeIssueViewFilter({ type: 'ProjectMilestone', projectMilestoneId: M1 })).toEqual({
      kind: 'milestone',
      milestoneId: M1,
    });
    expect(normalizeIssueViewFilter({ type: 'ProjectMilestone', projectMilestoneId: 'bad' })).toEqual({
      kind: 'empty',
    });
    expect(normalizeIssueViewFilter({ type: 'Project', projectId: P1 })).toEqual({
      kind: 'project',
      projectId: P1,
    });
    expect(normalizeIssueViewFilter({ type: 'Team', teamId: T1 })).toEqual({
      kind: 'team',
      teamId: T1,
    });
  });

  it('buildProjectSortComparator 支持按名称与时间排序', () => {
    const items = [
      { id: '1', name: 'Beta', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-03T00:00:00Z' },
      { id: '2', name: 'Alpha', createdAt: '2026-12-02T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' },
    ];
    expect([...items].sort(buildProjectSortComparator('name', 'ASC')).map((p) => p.id)).toEqual(['2', '1']);
    expect([...items].sort(buildProjectSortComparator('name', 'DESC')).map((p) => p.id)).toEqual(['1', '2']);
    expect([...items].sort(buildProjectSortComparator('createdAt', 'ASC')).map((p) => p.id)).toEqual(['1', '2']);
    expect([...items].sort(buildProjectSortComparator('updatedAt', 'DESC')).map((p) => p.id)).toEqual(['1', '2']);
  });
});

describe('3. 前端实时元数据刷新与项目工单摘要（projectDisplayHelper）', () => {
  it('shouldReloadMetaForEvent 在团队/项目/里程碑/标签/成员或未知事件时返回 true，仅工单/评论变更时返回 false', () => {
    expect(shouldReloadMetaForEvent({ entityType: 'Team' })).toBe(true);
    expect(shouldReloadMetaForEvent({ entityType: 'Project' })).toBe(true);
    expect(shouldReloadMetaForEvent({ entityType: 'ProjectMilestone' })).toBe(true);
    expect(shouldReloadMetaForEvent({ entityType: 'Label' })).toBe(true);
    expect(shouldReloadMetaForEvent({ entityType: 'User' })).toBe(true);
    expect(shouldReloadMetaForEvent({})).toBe(true);
    expect(shouldReloadMetaForEvent(null)).toBe(true);
    expect(shouldReloadMetaForEvent({ entityType: 'Issue' })).toBe(false);
    expect(shouldReloadMetaForEvent({ entityType: 'Comment' })).toBe(false);
  });

  it('buildProjectIssueSummary 统计总数与已完成数', () => {
    expect(
      buildProjectIssueSummary([
        { state: { type: 'completed' } },
        { state: { type: 'started' } },
        { state: { type: 'backlog' } },
        { state: null },
      ])
    ).toEqual({ total: 4, completed: 1, active: 3 });
    expect(buildProjectIssueSummary([])).toEqual({ total: 0, completed: 0, active: 0 });
  });
});
