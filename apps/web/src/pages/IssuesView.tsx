/**
 * 工单中心视图（列表 / 看板 / 表格三态 + 筛选 + 批量改状态 + 活跃/归档/回收站切换 + 保存为视图）
 */
import { useEffect, useState } from 'react';
import { BookmarkPlus, Kanban, List, Plus, Search, Table2 } from 'lucide-react';
import {
  api,
  formatShortDate,
  priorityInfo,
  STATE_TYPE_LABELS,
  type IssueItem,
  type TeamItem,
  type UserItem,
} from '../lib/api';
import { splitVisibleLabels } from '../lib/issueDisplayHelper';

export function IssuesView({
  title,
  teamId,
  projectId,
  assigneeId,
  triageOnly,
  teams,
  users,
  projects = [],
  onSelectIssue,
  onOpenCreate,
  refreshKey,
}: {
  title: string;
  teamId?: string;
  projectId?: string;
  assigneeId?: string;
  triageOnly?: boolean;
  teams: TeamItem[];
  users: UserItem[];
  projects?: Array<{ id: string; name: string }>;
  onSelectIssue: (id: string) => void;
  onOpenCreate: () => void;
  refreshKey: number;
}) {
  const [mode, setMode] = useState<'list' | 'board' | 'table'>('list');
  const [archiveMode, setArchiveMode] = useState<'active' | 'archived' | 'trashed'>('active');
  const [projectFilter, setProjectFilter] = useState(projectId || '');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<IssueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [triageOwner, setTriageOwner] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState('');

  useEffect(() => {
    setProjectFilter(projectId || '');
  }, [projectId, teamId, assigneeId, triageOnly]);

  const activeProjectFilter = projectId || projectFilter;

  async function load(overrides?: { q?: string; project?: string }) {
    setLoading(true);
    setError('');
    try {
      const nextQ = overrides?.q !== undefined ? overrides.q : q;
      const nextProject = overrides?.project !== undefined ? overrides.project : activeProjectFilter;
      const params = new URLSearchParams({ archiveMode, limit: '500' });
      if (teamId) params.set('teamId', teamId);
      if (nextProject) params.set('projectId', nextProject);
      if (assigneeId) params.set('assigneeId', assigneeId);
      if (nextQ.trim()) params.set('q', nextQ.trim());
      const res = await api<{ nodes: IssueItem[] }>(`/api/issues?${params.toString()}`);
      let nodes = res.nodes || [];
      if (triageOnly) nodes = nodes.filter((n) => n.state?.type === 'triage');
      setItems(nodes);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    setSelected([]);
  }, [teamId, activeProjectFilter, assigneeId, triageOnly, archiveMode, refreshKey]);

  useEffect(() => {
    if (triageOnly && teamId) {
      api<{ assigned?: { name?: string } | null }>(`/api/teams/${teamId}/triage`)
        .then((r) => setTriageOwner(r.assigned?.name || null))
        .catch(() => {});
    }
  }, [triageOnly, teamId]);

  async function bulkSetState(stateId: string) {
    if (!stateId || selected.length === 0) return;
    await api('/api/issues/bulk', {
      method: 'POST',
      body: JSON.stringify({ ids: selected, update: { state: { id: stateId } } }),
    });
    setSelected([]);
    await load();
  }

  async function saveAsView() {
    const viewName = window.prompt('输入自定义视图名称', `${title}筛选视图`);
    if (!viewName?.trim()) return;
    await api('/api/views/issue', {
      method: 'POST',
      body: JSON.stringify({
        name: viewName.trim(),
        filter: q.trim() ? { title: { containsIgnoreCase: q.trim() } } : {},
        displayOptions: { mode, archiveMode },
        parent: teamId ? { type: 'Team', teamId } : { type: 'Workspace' },
      }),
    });
    setSavedNotice('已保存至自定义视图');
    setTimeout(() => setSavedNotice(''), 2000);
  }

  const activeTeam = teams.find((t) => t.id === teamId) || teams[0];
  const boardColumns = ['triage', 'backlog', 'unstarted', 'started', 'completed', 'canceled'];

  return (
    <div className="h-full flex flex-col">
      {/* 顶部工具栏 */}
      <div
        className="px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0"
        style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface)' }}
      >
        <div className="flex items-center gap-3">
          <h1 className="text-[15px] font-medium m-0">{title}</h1>
          <span className="font-mono-id text-[12px]" style={{ color: 'var(--text-muted)' }}>
            {items.length}
          </span>
          {triageOnly && (
            <span className="text-[12px] px-2 py-0.5 rounded-md" style={{ background: 'var(--surface-raised)', color: 'var(--text-secondary)' }}>
              分诊值班：{triageOwner || '未配置'}
            </span>
          )}
          {savedNotice && <span className="text-[12px]" style={{ color: 'var(--success)' }}>{savedNotice}</span>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex items-center gap-1.5 h-8 px-2.5 rounded-md"
            style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)' }}
          >
            <Search size={13} style={{ color: 'var(--text-muted)' }} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && load()}
              placeholder="筛选编号或标题"
              className="w-36 bg-transparent border-0 outline-none text-[12px]"
              style={{ color: 'var(--text)' }}
            />
          </div>

          {!projectId && projects.length > 0 && (
            <select
              aria-label="按项目筛选"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="h-8 px-2 rounded-md text-[12px] max-w-[180px]"
              style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
            >
              <option value="">全部项目</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          )}

          <select
            value={archiveMode}
            onChange={(e) => setArchiveMode(e.target.value as 'active' | 'archived' | 'trashed')}
            className="h-8 px-2 rounded-md text-[12px]"
            style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
          >
            <option value="active">活跃</option>
            <option value="archived">已归档</option>
            <option value="trashed">回收站</option>
          </select>

          <div
            className="flex rounded-md overflow-hidden"
            style={{ border: '1px solid var(--border)', background: 'var(--surface-raised)' }}
          >
            {[
              { id: 'list', icon: List, label: '列表' },
              { id: 'board', icon: Kanban, label: '看板' },
              { id: 'table', icon: Table2, label: '表格' },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = mode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  title={tab.label}
                  onClick={() => setMode(tab.id as 'list' | 'board' | 'table')}
                  className="w-8 h-8 flex items-center justify-center cursor-pointer border-0"
                  style={{
                    background: active ? 'var(--surface)' : 'transparent',
                    color: active ? 'var(--text)' : 'var(--text-muted)',
                  }}
                >
                  <Icon size={14} />
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={saveAsView}
            title="保存为自定义视图"
            className="h-8 px-2.5 rounded-md text-[12px] flex items-center gap-1 cursor-pointer"
            style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
          >
            <BookmarkPlus size={14} />
            存视图
          </button>

          <button
            type="button"
            onClick={onOpenCreate}
            className="h-8 px-3 rounded-md text-[12px] font-medium flex items-center gap-1 cursor-pointer"
            style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}
          >
            <Plus size={14} />
            新建
          </button>
        </div>
      </div>

      {/* 批量操作条 */}
      {selected.length > 0 && (
        <div
          className="px-6 h-10 flex items-center gap-3 text-[12px]"
          style={{ background: 'var(--accent-soft)', borderBottom: '1px solid var(--border)' }}
        >
          <span>已选中 {selected.length} 项</span>
          <select
            defaultValue=""
            onChange={(e) => bulkSetState(e.target.value)}
            className="h-7 px-2 rounded-md text-[12px]"
            style={{ background: 'var(--surface)', border: '1px solid var(--border-strong)', color: 'var(--text)' }}
          >
            <option value="">批量改状态...</option>
            {(activeTeam?.states || []).map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setSelected([])}
            className="ml-auto text-[12px] bg-transparent border-0 cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
          >
            取消选择
          </button>
        </div>
      )}

      {/* 主体 */}
      <div className="flex-1 overflow-auto p-6">
        {error && (
          <div className="mb-4 px-4 py-3 rounded-lg text-[13px]" style={{ background: 'rgba(220,38,38,0.08)', color: 'var(--danger)' }}>
            {error}
          </div>
        )}

        {loading ? (
          <div className="space-y-2">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-10 rounded-lg" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }} />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div
            className="rounded-xl py-16 text-center space-y-3"
            style={{ background: 'var(--surface)', border: '1px dashed var(--border-strong)' }}
          >
            <div className="text-[14px] font-medium">暂无符合条件的工单</div>
            <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              {archiveMode !== 'active' ? '当前筛选的归档或回收站为空' : '你可以新建第一条工单，或去系统管理导入历史数据'}
            </div>
            <div className="flex justify-center gap-2 pt-1">
              {(q || (!projectId && projectFilter)) && (
                <button
                  type="button"
                  onClick={() => {
                    const nextProject = projectId || '';
                    setQ('');
                    if (!projectId) setProjectFilter('');
                    load({ q: '', project: nextProject });
                  }}
                  className="h-8 px-3 rounded-md text-[12px] cursor-pointer"
                  style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
                >
                  清空筛选
                </button>
              )}
              <button
                type="button"
                onClick={onOpenCreate}
                className="h-8 px-3 rounded-md text-[12px] font-medium cursor-pointer"
                style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}
              >
                新建工单
              </button>
            </div>
          </div>
        ) : mode === 'list' ? (
          <div className="rounded-xl overflow-hidden" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
            {items.map((item, idx) => {
              const p = priorityInfo(item.priority);
              const checked = selected.includes(item.id);
              return (
                <div
                  key={item.id}
                  onClick={() => onSelectIssue(item.id)}
                  className="h-10 px-4 flex items-center gap-3 cursor-pointer text-[13px]"
                  style={{
                    borderTop: idx === 0 ? 'none' : '1px solid var(--border)',
                    background: checked ? 'var(--accent-soft)' : 'transparent',
                  }}
                  onMouseEnter={(e) => {
                    if (!checked) e.currentTarget.style.background = 'var(--surface-hover)';
                  }}
                  onMouseLeave={(e) => {
                    if (!checked) e.currentTarget.style.background = 'transparent';
                  }}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() =>
                      setSelected((prev) =>
                        prev.includes(item.id) ? prev.filter((x) => x !== item.id) : [...prev, item.id]
                      )
                    }
                  />
                  <span
                    className="text-[11px] font-mono-id w-6 text-center shrink-0"
                    style={{ color: p.color }}
                    title={p.label}
                  >
                    {p.short}
                  </span>
                  <span className="font-mono-id text-[12px] w-[108px] whitespace-nowrap shrink-0" style={{ color: 'var(--text-muted)' }}>
                    {item.identifier}
                  </span>
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: item.state?.color || '#94a3b8' }} title={item.state?.name} />
                  <span className="truncate flex-1 font-normal">{item.title}</span>
                  {!projectId && item.project && (
                    <span
                      title={`所属项目：${item.project.name}`}
                      className="hidden lg:inline-flex items-center h-5 px-1.5 rounded text-[11px] max-w-[140px] truncate shrink-0"
                      style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
                    >
                      {item.project.name}
                    </span>
                  )}
                  <span className="hidden md:inline-block text-[11px] px-1.5 py-0.5 rounded shrink-0" style={{ background: 'var(--surface-raised)', color: 'var(--text-secondary)' }}>
                    {item.state?.name || '—'}
                  </span>
                  <div className="hidden md:flex items-center gap-1.5 shrink-0">
                    {(() => {
                      const { visible, overflowCount, overflowTitle } = splitVisibleLabels(item.labels, 2);
                      return (
                        <>
                          {visible.map((l) => (
                            <span
                              key={l.id}
                              className="h-5 px-1.5 rounded text-[11px] flex items-center gap-1 shrink-0"
                              style={{ background: 'var(--surface-raised)', color: 'var(--text-secondary)' }}
                            >
                              <span className="w-1.5 h-1.5 rounded-full" style={{ background: l.color }} />
                              {l.name}
                            </span>
                          ))}
                          {overflowCount > 0 && (
                            <span
                              title={overflowTitle}
                              aria-label={`还有 ${overflowCount} 个标签：${overflowTitle}`}
                              className="h-5 px-1.5 rounded text-[11px] flex items-center tabular-nums shrink-0"
                              style={{ background: 'var(--surface-raised)', color: 'var(--text-muted)' }}
                            >
                              +{overflowCount}
                            </span>
                          )}
                        </>
                      );
                    })()}
                  </div>
                  <span className="hidden sm:block text-[12px] w-20 truncate text-right" style={{ color: 'var(--text-muted)' }}>
                    {item.assignee?.name || '未指派'}
                  </span>
                  <span className="hidden lg:block font-mono-id text-[11px] w-20 text-right" style={{ color: 'var(--text-muted)' }}>
                    {formatShortDate(item.updatedAt)}
                  </span>
                </div>
              );
            })}
          </div>
        ) : mode === 'board' ? (
          <div className="flex gap-3 overflow-x-auto pb-2 items-start">
            {boardColumns.map((colType) => {
              const colItems = items.filter((i) => (i.state?.type || 'unstarted') === colType);
              return (
                <div
                  key={colType}
                  className="w-[260px] shrink-0 rounded-xl p-3 space-y-2"
                  style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)' }}
                >
                  <div className="flex items-center justify-between px-1 pb-1">
                    <span className="text-[12px] font-medium">{STATE_TYPE_LABELS[colType]}</span>
                    <span className="font-mono-id text-[11px]" style={{ color: 'var(--text-muted)' }}>{colItems.length}</span>
                  </div>
                  {colItems.length === 0 ? (
                    <div className="text-[11px] py-4 text-center" style={{ color: 'var(--text-muted)' }}>空</div>
                  ) : (
                    colItems.map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => onSelectIssue(it.id)}
                        className="w-full text-left p-3 rounded-lg space-y-1.5 cursor-pointer"
                        style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }}
                      >
                        <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          <span className="font-mono-id">{it.identifier}</span>
                          <span style={{ color: priorityInfo(it.priority).color }}>{priorityInfo(it.priority).short}</span>
                        </div>
                        <div className="text-[13px] line-clamp-2">{it.title}</div>
                        {!projectId && it.project && (
                          <div
                            title={`所属项目：${it.project.name}`}
                            className="text-[11px] px-1.5 py-0.5 rounded truncate"
                            style={{ background: 'var(--surface-raised)', color: 'var(--text-secondary)' }}
                          >
                            {it.project.name}
                          </div>
                        )}
                        <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          <span className="truncate">{it.assignee?.name || '未指派'}</span>
                          <span className="shrink-0">{it.state?.name || ''}</span>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-xl overflow-x-auto" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
            <table className="w-full text-[12px] border-collapse">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                  <th className="text-left px-4 py-2.5 font-medium">编号</th>
                  <th className="text-left px-4 py-2.5 font-medium">标题</th>
                  <th className="text-left px-4 py-2.5 font-medium">状态</th>
                  <th className="text-left px-4 py-2.5 font-medium">优先级</th>
                  <th className="text-left px-4 py-2.5 font-medium">负责人</th>
                  <th className="text-left px-4 py-2.5 font-medium">项目</th>
                  <th className="text-right px-4 py-2.5 font-medium">更新日期</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr
                    key={it.id}
                    onClick={() => onSelectIssue(it.id)}
                    className="cursor-pointer"
                    style={{ borderTop: '1px solid var(--border)' }}
                  >
                    <td className="px-4 py-2 font-mono-id" style={{ color: 'var(--text-muted)' }}>{it.identifier}</td>
                    <td className="px-4 py-2 font-normal">{it.title}</td>
                    <td className="px-4 py-2">{it.state?.name || '—'}</td>
                    <td className="px-4 py-2" style={{ color: priorityInfo(it.priority).color }}>{priorityInfo(it.priority).label}</td>
                    <td className="px-4 py-2">{it.assignee?.name || users.find(() => false)?.name || '未指派'}</td>
                    <td className="px-4 py-2">{it.project?.name || '—'}</td>
                    <td className="px-4 py-2 text-right font-mono-id" style={{ color: 'var(--text-muted)' }}>{formatShortDate(it.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
