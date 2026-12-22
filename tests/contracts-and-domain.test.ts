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
