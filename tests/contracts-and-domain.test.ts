/**
 * LinearGo 局域网极简口径：核心契约与领域逻辑验证测试
 * 1. 本机 135 份基准 JSON 与工具注册表 100% 对齐（含 43 只读集合、必填项、顶层参数类型）
 * 2. 引用解包器、筛选 AST、字段投影器、导入状态机
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTRACT_SUMMARY, READONLY_TOOL_NAMES, TOOL_CATALOG } from '@lineargo/contracts';
import {
  applySelection,
  canTransitionImportStatus,
  matchFilter,
  unwrapRef,
  unwrapValue,
} from '@lineargo/domain';
import { getToolCoverageReport } from '../apps/server/src/mcp/registry.js';
import { decryptApiToken, encryptApiToken, generateApiToken, hashToken } from '../apps/server/src/lib/crypto.js';
import { checkLatestRelease, isNewerVersion, normalizeSemver } from '../apps/server/src/lib/versionCheck.js';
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
} from '../apps/server/src/services/activityHelper.js';
import {
  filterAndPaginateTeams,
  filterSortAndPaginateUsers,
  normalizeDirectoryPagination,
  normalizeSearchText,
} from '../apps/server/src/services/directoryHelper.js';
import {
  canAccessDocument,
  canAccessProject,
  canAccessTeam,
  canAccessUser,
} from '../apps/server/src/services/accessHelper.js';
import {
  computeLabelDiff,
  computeReplaceLabelDiff,
  parseCommentTarget,
  parseLabelMutations,
} from '../apps/server/src/services/issueCommentHelper.js';
import {
  buildCommentThread,
  filterSelectableIssueLabels,
  splitVisibleLabels,
} from '../apps/web/src/lib/issueDisplayHelper.js';

const LINEAR_SCHEMA_DIR = process.env.LINEAR_MCP_SCHEMA_DIR || '';

describe('1. 135 份 Linear MCP 契约与注册表对齐', () => {
  it('基准目录总计 135 个工具，43 个只读，92 个读写', () => {
    expect(CONTRACT_SUMMARY.total).toBe(135);
    expect(CONTRACT_SUMMARY.readonlyCount).toBe(43);
    expect(CONTRACT_SUMMARY.writeCount).toBe(92);
    expect(CONTRACT_SUMMARY.unclassified).toEqual([]);
  });

  it('服务端声明式注册表零缺失、零多余，且与本机官方 JSON 名称/必填/顶层类型完全一致', () => {
    const report = getToolCoverageReport();
    expect(report.totalCatalog).toBe(135);
    expect(report.totalHandlers).toBe(135);
    expect(report.readonlyCount).toBe(43);
    expect(report.missing).toEqual([]);
    expect(report.extra).toEqual([]);

    if (LINEAR_SCHEMA_DIR && fs.existsSync(LINEAR_SCHEMA_DIR)) {
      const files = fs.readdirSync(LINEAR_SCHEMA_DIR).filter((f) => f.endsWith('.json')).sort();
      expect(files.length).toBe(135);
      for (const fn of files) {
        const raw = JSON.parse(fs.readFileSync(path.join(LINEAR_SCHEMA_DIR, fn), 'utf8'));
        const contract = TOOL_CATALOG.find((t) => t.name === raw.name);
        expect(contract, `缺失契约 ${raw.name}`).toBeTruthy();
        const rawReq = [...((raw.parameters?.required as string[]) || [])].sort();
        expect(contract!.required).toEqual(rawReq);
        const rawProps = Object.keys(raw.parameters?.properties || {}).sort();
        const catProps = Object.keys((contract!.inputSchema.properties as Record<string, unknown>) || {}).sort();
        expect(catProps).toEqual(rawProps);
      }
    }
    expect(READONLY_TOOL_NAMES.has('ListIssues')).toBe(true);
    expect(READONLY_TOOL_NAMES.has('CreateIssue')).toBe(false);
    expect(READONLY_TOOL_NAMES.has('ReadSkillGuide')).toBe(true);
  });
});

describe('2. 领域工具：引用解包、筛选 AST、字段投影与状态机', () => {
  it('unwrapRef 兼容多种 Linear 引用形态', () => {
    expect(unwrapRef({ id: '00000000-0000-4000-8000-000000000001' })?.id).toBe('00000000-0000-4000-8000-000000000001');
    expect(unwrapRef({ key: 'ENG' })?.key).toBe('ENG');
    expect(unwrapRef({ type: 'started' })?.type).toBe('started');
    expect(unwrapRef('ENG-123')?.identifier).toBe('ENG-123');
    expect(unwrapRef({ id: 'ENG-101' })?.id).toBeUndefined();
    expect(unwrapRef({ id: 'ENG-101' })?.identifier).toBe('ENG-101');
    expect(unwrapRef({ id: 'demo-proj-1' })?.slug).toBe('demo-proj-1');
    expect(unwrapRef({ url: 'https://linear.app/team/issue/DEV-42/test' })?.identifier).toBe('DEV-42');
    expect(unwrapRef('bob@example.com')?.email).toBe('bob@example.com');
    expect(unwrapRef('  Alice.Wang+1@Example.COM  ')?.email).toBe('Alice.Wang+1@Example.COM');
    expect(unwrapRef('ENG-123')?.email).toBeUndefined();
    expect(unwrapRef('https://example.com/@alice/profile')?.email).toBeUndefined();
    expect(unwrapRef('not an email@example.com')?.email).toBeUndefined();
    expect(unwrapValue({ none: true })).toBeNull();
    expect(unwrapValue({ number: 2 })).toBe(2);
  });

  it('matchFilter 支持等值、模糊、集合与逻辑组合', () => {
    const sample = {
      title: '修复局域网登录跳转异常',
      priority: 1,
      assignee: { id: 'u1' },
      labels: [{ name: 'Bug' }, { name: '后端' }],
    };
    expect(matchFilter(sample, { title: { containsIgnoreCase: '登录' }, priority: { eq: 1 } })).toBe(true);
    expect(matchFilter(sample, { labels: { some: { name: { eq: 'Bug' } } } })).toBe(true);
    expect(matchFilter(sample, { assignee: { eq: 'u1' } })).toBe(true);
    expect(matchFilter(sample, { priority: { in: [3, 4] } })).toBe(false);
    expect(matchFilter(sample, { or: [{ priority: { eq: 2 } }, { title: { contains: '局域网' } }] })).toBe(true);
    expect(matchFilter(sample, { not: { priority: { eq: 1 } } })).toBe(false);
  });

  it('applySelection 支持字段裁剪、grep 与 offset/limit', () => {
    const sample = {
      id: 'i1',
      title: '测试',
      description: '第一行 alpha\n第二行 beta\n第三行 alpha',
      secret: 'should-be-omitted',
    };
    const out = applySelection(sample, {
      title: true,
      description: { grep: 'alpha', offset: 0, limit: 20 },
    });
    expect(out.id).toBe('i1');
    expect(out.title).toBe('测试');
    expect(out.secret).toBeUndefined();
    expect(String(out.description)).toContain('alpha');
    expect(String(out.description)).not.toContain('beta');
  });

  it('导入批次状态机拒绝非法跳转', () => {
    expect(canTransitionImportStatus('uploaded', 'previewed')).toBe(true);
    expect(canTransitionImportStatus('previewed', 'importing')).toBe(true);
    expect(canTransitionImportStatus('completed', 'importing')).toBe(true);
    expect(canTransitionImportStatus('uploaded', 'completed')).toBe(false);
  });

  it('generateApiToken 返回 12 位前缀、5 位后缀与对应哈希', () => {
    const rw = generateApiToken('rw');
    expect(rw.prefix).toBe(rw.plaintext.slice(0, 12));
    expect(rw.prefix.startsWith('lg_rw_')).toBe(true);
    expect(rw.suffix).toBe(rw.plaintext.slice(-5));
    expect(rw.suffix.length).toBe(5);
    expect(rw.hash).toBe(hashToken(rw.plaintext));
  });

  it('encryptApiToken 与 decryptApiToken 往返一致且密文不含明文', () => {
    const sample = generateApiToken('ro').plaintext;
    const c1 = encryptApiToken(sample);
    const c2 = encryptApiToken(sample);
    expect(c1).not.toBe(c2);
    expect(c1).not.toContain(sample);
    expect(decryptApiToken(c1)).toBe(sample);
    expect(decryptApiToken(c2)).toBe(sample);
    expect(() => decryptApiToken(`${c1.slice(0, -1)}${c1.endsWith('A') ? 'B' : 'A'}`)).toThrow();
  });

  it('版本对比与 GitHub Release 检测支持静默降级且不返回下载链接', async () => {
    expect(normalizeSemver('v1.2.3')).toEqual([1, 2, 3]);
    expect(normalizeSemver('1.0.0-beta.1')).toBeNull();
    expect(isNewerVersion('1.0.0', 'v1.0.1')).toBe(true);
    expect(isNewerVersion('1.2.0', '1.10.0')).toBe(true);
    expect(isNewerVersion('1.0.0', 'v1.0.0')).toBe(false);
    expect(isNewerVersion('1.0.0', '0.9.9')).toBe(false);

    const newer = await checkLatestRelease({
      currentVersion: '1.0.0',
      repo: 'doncc/LinearGo',
      fetchImpl: async () =>
        new Response(JSON.stringify({ tag_name: 'v1.1.0', html_url: 'https://github.com/doncc/LinearGo/releases/tag/v1.1.0' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    expect(newer.hasUpdate).toBe(true);
    expect(newer.latestVersion).toBe('1.1.0');
    expect('html_url' in newer).toBe(false);

    const failed = await checkLatestRelease({
      currentVersion: '1.0.0',
      repo: 'doncc/LinearGo',
      fetchImpl: async () => new Response('Not Found', { status: 404 }),
    });
    expect(failed.hasUpdate).toBe(false);
    expect(failed.latestVersion).toBeNull();
  });
});

describe('3. 活动时间线辅助模块（activityHelper）', () => {
  it('normalizeActivityTargets 兼容官方数组与旧单值，并拒绝空值或超 10 项', () => {
    expect(
      normalizeActivityTargets({ issues: [{ id: 'ENG-101' }] }, 'issues', ['issue', 'issueId', 'id'], '缺少工单标识', '工单')
    ).toEqual([{ id: 'ENG-101' }]);
    expect(
      normalizeActivityTargets({ issueId: 'ENG-101' }, 'issues', ['issue', 'issueId', 'id'], '缺少工单标识', '工单')
    ).toEqual(['ENG-101']);
    expect(() =>
      normalizeActivityTargets({}, 'issues', ['issue', 'issueId', 'id'], '缺少工单标识', '工单')
    ).toThrow('缺少工单标识');
    expect(() =>
      normalizeActivityTargets({ issues: [] }, 'issues', ['issue', 'issueId', 'id'], '缺少工单标识', '工单')
    ).toThrow('缺少工单标识');
    const eleven = Array.from({ length: 11 }, (_, idx) => ({ id: `ENG-${idx + 1}` }));
    expect(() =>
      normalizeActivityTargets({ issues: eleven }, 'issues', ['issue', 'issueId', 'id'], '缺少工单标识', '工单')
    ).toThrow('单次最多查询 10 个工单');
  });

  it('parseActivityDateRange 与 filterSortAndPaginateTimeline 正确过滤、倒序排序并分页', () => {
    expect(() => parseActivityDateRange({ from: 'not-a-date' })).toThrow('不是有效的时间格式');
    const entries: TimelineEntry[] = [
      { id: '1', at: '2026-12-20T10:00:00.000Z', type: 'created', actor: null, description: '创建' },
      { id: '2', at: '2026-12-21T10:00:00.000Z', type: 'comment', actor: null, description: '评论一' },
      { id: '3', at: '2026-12-22T10:00:00.000Z', type: 'comment', actor: null, description: '评论二' },
    ];
    const dr = parseActivityDateRange({ from: '2026-12-21T00:00:00.000Z', to: '2026-12-22T12:00:00.000Z' });
    const page1 = filterSortAndPaginateTimeline(entries, dr, normalizeActivityPagination({ skip: 0, limit: 1 }));
    expect(page1.pagination).toEqual({ total: 2, skip: 0, limit: 1, hasMore: true });
    expect(page1.timeline.map((e) => e.id)).toEqual(['3']);

    const inverted = parseActivityDateRange({ from: '2026-12-23T00:00:00.000Z', to: '2026-12-21T00:00:00.000Z' });
    const empty = filterSortAndPaginateTimeline(entries, inverted, normalizeActivityPagination({}));
    expect(empty.pagination.total).toBe(0);
    expect(empty.timeline).toEqual([]);
  });

  it('parseActivityInclude、normalizeActivityPagination、isFieldSelected 与 buildActivityResponse 边界行为正确', () => {
    expect([...parseActivityInclude(undefined, ['history', 'comments'])]).toEqual(['history', 'comments']);
    expect([...parseActivityInclude(['comments', 'invalid'], ['history', 'comments'])]).toEqual(['comments']);
    expect(normalizeActivityPagination({ limit: 999, skip: -5 })).toEqual({ limit: 100, skip: 0 });
    expect(isFieldSelected(undefined, 'comments')).toBe(false);
    expect(isFieldSelected({ title: true }, 'comments')).toBe(false);
    expect(isFieldSelected({ comments: { select: { body: true } } }, 'comments')).toBe(true);
    expect(formatActivityLogDescription('工单 ENG-1', 'updated', { stateId: 's1' })).toContain('stateId');

    const single = buildActivityResponse(
      [{ issue: { id: 'i1', identifier: 'ENG-1' }, pagination: { total: 0, skip: 0, limit: 50, hasMore: false }, timeline: [] }],
      'issueId',
      false
    ) as Record<string, unknown>;
    expect(single.issueId).toBe('i1');
    expect(single.items).toEqual([]);

    const batch = buildActivityResponse(
      [
        { issue: { id: 'i1' }, timeline: [] },
        { issue: { id: 'i2' }, timeline: [] },
      ],
      'issueId',
      true
    ) as Record<string, unknown>;
    expect(batch.count).toBe(2);
    expect(Array.isArray(batch.results)).toBe(true);
  });
});

describe('4. 成员与团队目录辅助模块（directoryHelper）', () => {
  it('normalizeSearchText 支持大小写与重音不敏感规范化', () => {
    expect(normalizeSearchText('  Élodie  ')).toBe('elodie');
    expect(normalizeSearchText('EXAMPLE.COM')).toBe('example.com');
  });

  it('normalizeDirectoryPagination 正确处理默认分页、夹紧与无分页调用', () => {
    expect(normalizeDirectoryPagination({}, 50, 250)).toBeNull();
    expect(normalizeDirectoryPagination({ paginate: true }, 50, 250)).toEqual({ skip: 0, limit: 50 });
    expect(normalizeDirectoryPagination({ limit: 999, skip: -5 }, 50, 250)).toEqual({ skip: 0, limit: 250 });
    expect(normalizeDirectoryPagination({ limit: 0, skip: 2 }, 25, 50)).toEqual({ skip: 2, limit: 1 });
    expect(normalizeDirectoryPagination({ limit: 100 }, 25, 50)).toEqual({ skip: 0, limit: 50 });
  });

  it('filterSortAndPaginateUsers 支持关键词、团队成员过滤、排序与字段投影', () => {
    const sampleUsers = [
      {
        id: 'u1',
        name: 'Élodie',
        displayName: 'Élodie',
        email: 'elodie@example.com',
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-22T00:00:00.000Z',
      },
      {
        id: 'u2',
        name: 'bob',
        displayName: 'bob',
        email: 'bob@example.com',
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
      {
        id: 'u3',
        name: 'alpha',
        displayName: 'alpha',
        email: 'alpha@example.com',
        createdAt: '2026-12-21T00:00:00.000Z',
        updatedAt: '2026-12-22T00:00:00.000Z',
      },
    ];

    expect(filterSortAndPaginateUsers(sampleUsers, { query: 'elodie' }).map((u) => u.id)).toEqual(['u1']);
    expect(filterSortAndPaginateUsers(sampleUsers, { query: 'BOB' }).map((u) => u.id)).toEqual(['u2']);
    expect(
      filterSortAndPaginateUsers(sampleUsers, { memberUserIds: new Set(['u1', 'u3']), orderBy: 'updatedAt' }).map((u) => u.id)
    ).toEqual(['u3', 'u1']);
    expect(
      filterSortAndPaginateUsers(sampleUsers, { memberUserIds: new Set(), orderBy: 'updatedAt' })
    ).toEqual([]);
    expect(
      filterSortAndPaginateUsers(sampleUsers, { orderBy: 'createdAt', limit: 2, skip: 1 }).map((u) => u.id)
    ).toEqual(['u3', 'u1']);
    expect(
      filterSortAndPaginateUsers(sampleUsers, { query: 'bob', select: { email: true } })
    ).toEqual([{ id: 'u2', email: 'bob@example.com' }]);
    // 未指定 orderBy 与分页时保持 Web 端原有创建时间升序全量返回
    expect(filterSortAndPaginateUsers(sampleUsers).map((u) => u.id)).toEqual(['u1', 'u3', 'u2']);
  });

  it('filterAndPaginateTeams 支持关键词、负责人过滤、分页与字段投影', () => {
    const sampleTeams = [
      { id: 't1', name: 'Operations', key: 'OPS' },
      { id: 't2', name: 'Engineering', key: 'ENG' },
      { id: 't3', name: 'Quality', key: 'QA' },
    ];

    expect(filterAndPaginateTeams(sampleTeams, { query: 'oper' }).map((t) => t.id)).toEqual(['t1']);
    expect(filterAndPaginateTeams(sampleTeams, { query: 'eng' }).map((t) => t.id)).toEqual(['t2']);
    expect(
      filterAndPaginateTeams(sampleTeams, { ownerTeamIds: new Set(['t1', 't3']) }).map((t) => t.id)
    ).toEqual(['t1', 't3']);
    expect(filterAndPaginateTeams(sampleTeams, { ownerTeamIds: new Set() })).toEqual([]);
    expect(filterAndPaginateTeams(sampleTeams, { limit: 1, skip: 1 }).map((t) => t.id)).toEqual(['t2']);
    expect(filterAndPaginateTeams(sampleTeams, { query: 'OPS', select: { key: true } })).toEqual([
      { id: 't1', key: 'OPS' },
    ]);
  });
});

describe('5. 严格团队隔离访问控制（accessHelper 纯判定）', () => {
  it('canAccessTeam 与 canAccessUser 正确处理管理员、同团队成员与空团队', () => {
    expect(canAccessTeam(null, 't-any')).toBe(true);
    expect(canAccessTeam(new Set(['t1']), 't1')).toBe(true);
    expect(canAccessTeam(new Set(['t1']), 't2')).toBe(false);
    expect(canAccessTeam(new Set(), 't1')).toBe(false);
    expect(canAccessTeam(new Set(['t1']), null)).toBe(false);

    expect(canAccessUser(null, 'u-any')).toBe(true);
    expect(canAccessUser(new Set(['u1', 'u2']), 'u2')).toBe(true);
    expect(canAccessUser(new Set(['u1']), 'u2')).toBe(false);
    expect(canAccessUser(new Set(['u1']), null)).toBe(false);
  });

  it('canAccessProject 严格按关联团队与主负责团队判定，孤儿项目非管理员不可见', () => {
    expect(canAccessProject(null, [], null)).toBe(true);
    expect(canAccessProject(new Set(['t1']), ['t1', 't2'], null)).toBe(true);
    expect(canAccessProject(new Set(['t1']), ['t2'], 't1')).toBe(true);
    expect(canAccessProject(new Set(['t1']), ['t2'], 't3')).toBe(false);
    expect(canAccessProject(new Set(['t1']), [], null)).toBe(false);
    expect(canAccessProject(new Set(), ['t1'], 't1')).toBe(false);
  });

  it('canAccessDocument 叠加个人私有/共享规则与团队/项目归属校验', () => {
    const admin = { userId: 'u-admin', role: 'admin' as const };
    const member = { userId: 'u-m', role: 'member' as const };
    const noTeam = new Set<string>();
    const noProj = new Set<string>();
    const shared = new Set(['d-shared']);

    expect(canAccessDocument(admin, { parentType: 'project', parentId: 'p-secret', personal: true }, null, null, new Set(), 'd1')).toBe(true);
    expect(canAccessDocument(member, { ownerId: 'u-m', personal: true, parentType: 'project', parentId: 'p-other' }, noTeam, noProj, shared, 'd2')).toBe(true);
    expect(canAccessDocument(member, { ownerId: 'u-other', personal: true, parentType: 'project', parentId: 'p-other' }, noTeam, noProj, shared, 'd-shared')).toBe(true);
    expect(canAccessDocument(member, { ownerId: 'u-other', personal: false, parentType: 'project', parentId: 'p-other' }, noTeam, noProj, shared, 'd3')).toBe(false);
    expect(canAccessDocument(member, { ownerId: 'u-other', personal: false, parentType: 'project', parentId: 'p-ok' }, new Set(['t1']), new Set(['p-ok']), shared, 'd4')).toBe(true);
    expect(canAccessDocument(member, { ownerId: 'u-other', personal: false, parentType: 'team', parentId: 't-other' }, new Set(['t1']), new Set(['p-ok']), shared, 'd5')).toBe(false);
    expect(canAccessDocument(member, { ownerId: 'u-other', personal: false, parentType: 'team', parentId: 't1' }, new Set(['t1']), new Set(['p-ok']), shared, 'd6')).toBe(true);
    expect(canAccessDocument(member, { ownerId: 'u-other', personal: false, parentType: 'workspace' }, noTeam, noProj, shared, 'd7')).toBe(true);
    expect(canAccessDocument(member, { ownerId: 'u-other', personal: false, parentType: 'personal' }, noTeam, noProj, shared, 'd8')).toBe(false);
  });
});

describe('6. 评论挂载目标与标签变更辅助模块（issueCommentHelper）', () => {
  const UUID_1 = '11111111-1111-4111-8111-111111111111';
  const UUID_2 = '22222222-2222-4222-8222-222222222222';
  const UUID_3 = '33333333-3333-4333-8333-333333333333';

  it('parseCommentTarget 支持契约 target 全部分支、大小写归一化与 anchor 标记', () => {
    expect(parseCommentTarget({ body: 'hi', target: { type: 'Issue', id: UUID_1 } })).toEqual({
      kind: 'entity',
      entityType: 'Issue',
      ref: UUID_1,
      parentId: null,
      hasAnchor: false,
    });
    expect(parseCommentTarget({ body: 'hi', target: { type: 'issue', id: 'ENG-42' } })).toEqual({
      kind: 'entity',
      entityType: 'Issue',
      ref: 'ENG-42',
      parentId: null,
      hasAnchor: false,
    });
    expect(parseCommentTarget({ body: 'hi', target: { type: 'Project', id: UUID_1 } })).toEqual({
      kind: 'entity',
      entityType: 'Project',
      ref: UUID_1,
      parentId: null,
      hasAnchor: false,
    });
    expect(parseCommentTarget({ body: 'hi', target: { type: 'ProjectUpdate', id: UUID_2 } })).toEqual({
      kind: 'entity',
      entityType: 'ProjectUpdate',
      ref: UUID_2,
      parentId: null,
      hasAnchor: false,
    });
    expect(parseCommentTarget({ body: 'hi', target: { type: 'Document', id: UUID_2, anchor: { text: '摘要' } } })).toEqual({
      kind: 'entity',
      entityType: 'Document',
      ref: UUID_2,
      parentId: null,
      hasAnchor: true,
    });
    expect(parseCommentTarget({ body: 'hi', target: { type: 'ProjectMilestone', id: UUID_3, anchor: { text: 'M1' } } })).toEqual({
      kind: 'entity',
      entityType: 'ProjectMilestone',
      ref: UUID_3,
      parentId: null,
      hasAnchor: true,
    });
    expect(parseCommentTarget({ body: 'reply', target: { type: 'Comment', id: UUID_3 } })).toEqual({
      kind: 'reply',
      commentId: UUID_3,
      hasAnchor: false,
    });
  });

  it('parseCommentTarget 拒绝延后实体、非法类型与缺失/无效 ID，并兼容旧平铺参数', () => {
    for (const type of ['Initiative', 'InitiativeUpdate', 'Post', 'PullRequest', 'PullRequestComment']) {
      expect(() => parseCommentTarget({ body: 'x', target: { type, id: UUID_1 } })).toThrow('暂不支持');
    }
    expect(() => parseCommentTarget({ body: 'x', target: { type: 'Unknown', id: UUID_1 } })).toThrow('不支持的评论挂载目标类型');
    expect(() => parseCommentTarget({ body: 'x', target: { type: 'Issue', id: '' } })).toThrow('请指定评论挂载目标的 id');
    expect(() => parseCommentTarget({ body: 'x', target: { type: 'Comment', id: 'not-uuid' } })).toThrow('有效的 UUID');
    expect(() => parseCommentTarget({ body: 'x', target: 'bad' })).toThrow('必须是对象');
    expect(() => parseCommentTarget({ body: 'x', parentId: 'bad-id' })).toThrow('parentId 必须是有效的 UUID');

    expect(parseCommentTarget({ body: 'legacy', issueId: UUID_1 })).toEqual({
      kind: 'entity',
      entityType: 'Issue',
      ref: UUID_1,
      parentId: null,
      hasAnchor: false,
    });
    expect(parseCommentTarget({ body: 'legacy', projectId: UUID_2 })).toEqual({
      kind: 'entity',
      entityType: 'Project',
      ref: UUID_2,
      parentId: null,
      hasAnchor: false,
    });
    expect(parseCommentTarget({ body: 'legacy', entity: { type: 'comment', id: UUID_3 } })).toEqual({
      kind: 'reply',
      commentId: UUID_3,
      hasAnchor: false,
    });
    expect(parseCommentTarget({ body: 'legacy', parentId: UUID_3 })).toEqual({
      kind: 'parent_lookup',
      parentId: UUID_3,
    });
    expect(parseCommentTarget({ body: 'none' })).toBeNull();
  });

  it('parseLabelMutations 严格区分 delta、replace 与非法输入', () => {
    expect(parseLabelMutations([{ type: 'add', ids: [UUID_1] }])).toEqual({
      mode: 'delta',
      ops: [{ op: 'add', refs: [UUID_1] }],
    });
    expect(parseLabelMutations([{ type: 'add', labels: [{ id: UUID_1 }, { name: 'Bug' }] }, { type: 'remove', ids: [UUID_2] }])).toEqual({
      mode: 'delta',
      ops: [
        { op: 'add', refs: [{ id: UUID_1 }, { name: 'Bug' }] },
        { op: 'remove', refs: [UUID_2] },
      ],
    });
    expect(parseLabelMutations([{ id: UUID_1 }, { name: 'Bug' }])).toEqual({
      mode: 'replace',
      refs: [{ id: UUID_1 }, { name: 'Bug' }],
    });
    expect(parseLabelMutations([])).toEqual({ mode: 'replace', refs: [] });

    expect(() => parseLabelMutations([{ type: 'add', ids: [UUID_1] }, { id: UUID_2 }])).toThrow('不支持混合');
    expect(() => parseLabelMutations([{ type: 'set', ids: [UUID_1] }])).toThrow('不支持的 labels 操作类型');
    expect(() => parseLabelMutations([{ type: 'add', ids: [] }])).toThrow('非空数组');
    expect(() => parseLabelMutations([{ type: 'remove' }])).toThrow('必须提供非空');
    expect(() => parseLabelMutations(null)).toThrow('必须是数组');
    expect(() => parseLabelMutations('Bug')).toThrow('必须是数组');
  });

  it('computeLabelDiff 与 computeReplaceLabelDiff 顺序计算净增删并保留未变更存量', () => {
    // 已有 UUID_1：添加 UUID_2 后保留 UUID_1，净新增仅 UUID_2
    expect(computeLabelDiff([UUID_1], [{ op: 'add', resolvedIds: [UUID_2] }])).toEqual({
      beforeIds: [UUID_1],
      afterIds: [UUID_1, UUID_2],
      addedIds: [UUID_2],
      removedIds: [],
    });
    // 已有 UUID_1, UUID_2：先删 UUID_1 再加回 UUID_1，同时删 UUID_2 并加 UUID_3
    expect(
      computeLabelDiff([UUID_1, UUID_2], [
        { op: 'remove', resolvedIds: [UUID_1, UUID_2] },
        { op: 'add', resolvedIds: [UUID_1, UUID_3] },
      ])
    ).toEqual({
      beforeIds: [UUID_1, UUID_2],
      afterIds: [UUID_1, UUID_3],
      addedIds: [UUID_3],
      removedIds: [UUID_2],
    });
    // 全量替换：保留 UUID_1，新增 UUID_3，移除 UUID_2
    expect(computeReplaceLabelDiff([UUID_1, UUID_2], [UUID_1, UUID_3])).toEqual({
      beforeIds: [UUID_1, UUID_2],
      afterIds: [UUID_1, UUID_3],
      addedIds: [UUID_3],
      removedIds: [UUID_2],
    });
  });
});

describe('7. 前端列表标签与评论线程辅助模块（issueDisplayHelper）', () => {
  it('splitVisibleLabels 正确裁剪前 2 个并生成溢出计数与提示文本', () => {
    const sample = [
      { id: '1', name: 'Bug', color: '#f00' },
      { id: '2', name: 'Feature', color: '#0f0' },
      { id: '3', name: 'Improvement', color: '#00f' },
      { id: '4', name: 'perf', color: '#ff0' },
    ];
    const r1 = splitVisibleLabels(sample, 2);
    expect(r1.visible.map((l) => l.name)).toEqual(['Bug', 'Feature']);
    expect(r1.overflowCount).toBe(2);
    expect(r1.overflowTitle).toBe('Improvement、perf');

    const r2 = splitVisibleLabels(sample.slice(0, 2), 2);
    expect(r2.overflowCount).toBe(0);
    expect(r2.overflowTitle).toBe('');
  });

  it('filterSelectableIssueLabels 排除停用与分组标签并按团队过滤', () => {
    const labels = [
      { id: '1', name: 'Bug', color: '#f00', teamId: null },
      { id: '2', name: 'TeamAOnly', color: '#0f0', teamId: 't-a' },
      { id: '3', name: 'TeamBOnly', color: '#00f', teamId: 't-b' },
      { id: '4', name: 'Retired', color: '#999', teamId: null, retiredAt: '2026-12-01T00:00:00Z' },
      { id: '5', name: 'Group', color: '#888', teamId: null, isGroup: true },
    ];
    expect(filterSelectableIssueLabels(labels, 't-a').map((l) => l.name)).toEqual(['Bug', 'TeamAOnly']);
    expect(filterSelectableIssueLabels(labels, null).map((l) => l.name)).toEqual(['Bug']);
  });

  it('buildCommentThread 正确归组回复、限制缩进深度、处理已删父评论与环保护', () => {
    const list = [
      { id: 'c1', parentId: null, createdAt: '1', author: { name: 'Alice' } },
      { id: 'c2', parentId: null, createdAt: '2', author: { name: 'Bob' } },
      { id: 'c1-1', parentId: 'c1', createdAt: '3', author: { name: 'Carol' } },
      { id: 'c1-1-1', parentId: 'c1-1', createdAt: '4', author: { name: 'Dave' } },
      { id: 'c1-1-1-1', parentId: 'c1-1-1', createdAt: '5', author: { name: 'Eve' } },
      { id: 'orphan', parentId: 'deleted-parent', createdAt: '6', author: { name: 'Frank' } },
    ];
    const nodes = buildCommentThread(list);
    expect(nodes.map((n) => [n.comment.id, n.depth, n.replyToName, n.parentMissing])).toEqual([
      ['c1', 0, null, false],
      ['c1-1', 1, 'Alice', false],
      ['c1-1-1', 2, 'Carol', false],
      ['c1-1-1-1', 2, 'Dave', false],
      ['c2', 0, null, false],
      ['orphan', 0, null, true],
    ]);

    // 环形引用不得死循环或丢失节点
    const cyclic = [
      { id: 'a', parentId: 'b', createdAt: '1', author: { name: 'A' } },
      { id: 'b', parentId: 'a', createdAt: '2', author: { name: 'B' } },
    ];
    expect(buildCommentThread(cyclic).map((n) => n.comment.id)).toEqual(['a', 'b']);
  });
});
