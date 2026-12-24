/**
 * 项目与里程碑、迭代周期、文档库、标签/模板/自定义视图/主页资源页面集合
 */
import { useEffect, useState } from 'react';
import { FileText, Folder, Link as LinkIcon, Pencil, Pin, Plus, RotateCcw, Target, Trash2 } from 'lucide-react';
import {
  api,
  formatShortDate,
  HEALTH_LABELS,
  priorityInfo,
  PROJECT_STATE_LABELS,
  type IssueItem,
  type LabelItem,
  type TeamItem,
} from '../lib/api';
import { buildProjectIssueSummary } from '../lib/projectDisplayHelper';
import { MarkdownContent } from '../components/MarkdownContent';

// ============== 1. 项目、里程碑与进度更新 ==============
interface ProjectItem {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  content?: string | null;
  state: string;
  health: string;
  issueCount?: number;
  startDate?: string | null;
  targetDate?: string | null;
  lead?: { name: string } | null;
  leadTeam?: { id: string; key: string; name: string; color?: string } | null;
  teams?: Array<{ id: string; key: string; name: string; color?: string }>;
  slackChannel?: { channelName?: string } | null;
  milestones: Array<{ id: string; name: string; targetDate?: string | null }>;
}

export function ProjectsPage({
  teams = [],
  refreshKey = 0,
  onChanged,
  onSelectIssue,
  onViewProjectIssues,
}: {
  teams?: TeamItem[];
  refreshKey?: number;
  onChanged?: () => void;
  onSelectIssue?: (id: string) => void;
  onViewProjectIssues?: (projectId: string) => void;
}) {
  const [items, setItems] = useState<ProjectItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [teamId, setTeamId] = useState(teams[0]?.id || '');
  const [msName, setMsName] = useState('');
  const [updateBody, setUpdateBody] = useState('');
  const [updates, setUpdates] = useState<Array<{ id: string; body: string; health: string; createdAt: string }>>([]);
  const [projectIssues, setProjectIssues] = useState<IssueItem[]>([]);
  const [issuesLoading, setIssuesLoading] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!teamId && teams[0]?.id) setTeamId(teams[0].id);
    if (teamId && teams.length > 0 && !teams.some((t) => t.id === teamId)) setTeamId(teams[0].id);
  }, [teams, teamId]);

  async function load() {
    const res = await api<{ nodes: ProjectItem[] }>('/api/projects');
    const nodes = res.nodes || [];
    setItems(nodes);
    setActiveId((prev) => {
      if (prev && nodes.some((p) => p.id === prev)) return prev;
      return nodes[0]?.id || null;
    });
  }

  useEffect(() => {
    load();
  }, [refreshKey]);

  useEffect(() => {
    if (!activeId) {
      setUpdates([]);
      setProjectIssues([]);
      return;
    }
    let alive = true;
    setIssuesLoading(true);
    api<{ nodes: Array<{ id: string; body: string; health: string; createdAt: string }> }>(`/api/projects/${activeId}/updates`)
      .then((r) => {
        if (alive) setUpdates(r.nodes || []);
      })
      .catch(() => {
        if (alive) setUpdates([]);
      });
    api<{ nodes: IssueItem[] }>(`/api/issues?projectId=${encodeURIComponent(activeId)}&limit=500`)
      .then((r) => {
        if (alive) setProjectIssues(r.nodes || []);
      })
      .catch(() => {
        if (alive) setProjectIssues([]);
      })
      .finally(() => {
        if (alive) setIssuesLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [activeId, refreshKey]);

  const active = items.find((p) => p.id === activeId);
  const issueSummary = buildProjectIssueSummary(projectIssues);
  const noTeamAssigned = teams.length === 0;

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    if (noTeamAssigned) {
      setNotice('当前账号尚未被分配到任何团队，无法新建项目');
      return;
    }
    try {
      setNotice('');
      await api('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          description: desc,
          teams: teamId ? [{ id: teamId }] : undefined,
        }),
      });
      setName('');
      setDesc('');
      await load();
      onChanged?.();
    } catch (err) {
      setNotice((err as Error).message);
    }
  }

  return (
    <div className="h-full flex flex-col">
      <div className="px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0" style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface)' }}>
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="text-[15px] font-medium m-0 whitespace-nowrap">项目与里程碑</h1>
          <span className="font-mono-id text-[12px] shrink-0" style={{ color: 'var(--text-muted)' }}>{items.length}</span>
          {notice && <span className="text-[12px] truncate" style={{ color: 'var(--warning)' }}>{notice}</span>}
        </div>
        <form onSubmit={create} className="flex flex-wrap items-center gap-2 w-full sm:w-auto min-w-0">
          {!noTeamAssigned && (
            <select
              value={teamId}
              onChange={(e) => setTeamId(e.target.value)}
              className="h-8 px-2 rounded-md text-[12px] max-w-full sm:max-w-[200px] min-w-0 truncate"
              style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
            >
              {teams.map((t) => (
                <option key={t.id} value={t.id}>{t.key} · {t.name}</option>
              ))}
            </select>
          )}
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="新项目名称" className="h-8 px-2.5 rounded-md text-[12px] flex-1 sm:flex-none min-w-[120px] sm:w-40" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }} />
          <input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="一句话目标" className="hidden md:block h-8 px-2.5 rounded-md text-[12px] w-44" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }} />
          <button
            type="submit"
            disabled={noTeamAssigned}
            title={noTeamAssigned ? '当前账号尚未被分配到任何团队，无法新建项目' : undefined}
            className="h-8 px-3 rounded-md text-[12px] font-medium flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}
          >
            <Plus size={14} />新建
          </button>
        </form>
      </div>

      <div className="flex-1 overflow-auto p-6 grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="space-y-2 lg:col-span-1">
          {items.length === 0 ? (
            <div className="p-8 text-center rounded-xl text-[12px]" style={{ background: 'var(--surface)', border: '1px dashed var(--border-strong)', color: 'var(--text-muted)' }}>
              {noTeamAssigned ? '当前账号尚未被分配到任何团队，暂无可见项目' : '暂无项目，可在右上角创建'}
            </div>
          ) : (
            items.map((p) => {
              const h = HEALTH_LABELS[p.health] || HEALTH_LABELS.onTrack;
              const selected = p.id === activeId;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setActiveId(p.id)}
                  className="w-full text-left p-4 rounded-xl space-y-1.5 cursor-pointer"
                  style={{
                    background: 'var(--surface)',
                    border: `1px solid ${selected ? 'var(--accent)' : 'var(--border)'}`,
                    color: 'var(--text)',
                  }}
                >
                  <div className="flex items-center gap-2">
                    <Target size={14} style={{ color: 'var(--text-muted)' }} />
                    <span className="font-medium text-[13px] truncate flex-1">{p.name}</span>
                    <span className="w-2 h-2 rounded-full" style={{ background: h.color }} title={h.label} />
                  </div>
                  <div className="text-[12px] truncate" style={{ color: 'var(--text-secondary)' }}>{p.description || '暂无摘要'}</div>
                  <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    <span>{PROJECT_STATE_LABELS[p.state] || p.state}</span>
                    <span className="tabular-nums">工单 {p.issueCount || 0} · 里程碑 {p.milestones.length}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="lg:col-span-2">
          {active ? (
            <div className="rounded-xl p-6 space-y-6" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[17px] font-medium m-0">{active.name}</h2>
                    <span className="text-[11px] px-2 py-0.5 rounded-md" style={{ background: 'var(--surface-raised)', color: 'var(--text-secondary)' }}>
                      {PROJECT_STATE_LABELS[active.state] || active.state}
                    </span>
                    <span className="text-[11px] px-2 py-0.5 rounded-md tabular-nums" style={{ background: 'var(--surface-raised)', color: 'var(--text-secondary)' }}>
                      工单 {active.issueCount ?? issueSummary.total}
                    </span>
                  </div>
                  {(active.teams?.length || active.leadTeam) && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span style={{ color: 'var(--text-muted)' }}>所属团队</span>
                      {(active.teams?.length ? active.teams : active.leadTeam ? [active.leadTeam] : []).map((t) => (
                        <span
                          key={t.id}
                          className="px-1.5 py-0.5 rounded font-mono-id"
                          style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
                        >
                          {t.key} · {t.name}
                        </span>
                      ))}
                    </div>
                  )}
                  {active.description && active.description.trim() ? (
                    <div className="mt-1">
                      <MarkdownContent content={active.description} compact />
                    </div>
                  ) : (
                    <p className="text-[13px] mt-1 mb-0" style={{ color: 'var(--text-secondary)' }}>暂无项目摘要</p>
                  )}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await api<{ channel?: { channelName: string }; _linearGoNotice?: { reason: string } }>(
                        `/api/projects/${active.id}/slack-channel`,
                        { method: 'POST', body: JSON.stringify({}) }
                      );
                      setNotice(res._linearGoNotice?.reason || `已登记频道 ${res.channel?.channelName || ''}`);
                      await load();
                    }}
                    className="h-8 px-3 rounded-md text-[12px] cursor-pointer"
                    style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
                  >
                    {active.slackChannel?.channelName ? `频道：${active.slackChannel.channelName}` : '关联通知群'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api(`/api/projects/${active.id}`, { method: 'DELETE' });
                      setActiveId(null);
                      await load();
                      onChanged?.();
                    }}
                    className="h-8 px-2.5 rounded-md cursor-pointer"
                    style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-muted)' }}
                    title="移入回收站（工单仅解除关联）"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              {/* 项目正文 */}
              {active.content && active.content.trim() && (
                <div className="space-y-2 pt-4" style={{ borderTop: '1px solid var(--border)' }}>
                  <div className="text-[13px] font-medium">项目说明</div>
                  <div
                    className="p-4 rounded-lg md-surface-nested max-h-80 overflow-y-auto"
                    style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)' }}
                  >
                    <MarkdownContent content={active.content} compact />
                  </div>
                </div>
              )}

              {/* 关联工单 */}
              <div className="space-y-2.5 pt-4" style={{ borderTop: '1px solid var(--border)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-medium">关联工单</span>
                    <span className="text-[11px] font-mono-id tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      共 {issueSummary.total} · 已完成 {issueSummary.completed}
                    </span>
                  </div>
                  {onViewProjectIssues && (
                    <button
                      type="button"
                      onClick={() => onViewProjectIssues(active.id)}
                      className="h-7 px-2.5 rounded-md text-[12px] cursor-pointer"
                      style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--accent)' }}
                    >
                      在工单中心查看
                    </button>
                  )}
                </div>
                {issuesLoading ? (
                  <div className="text-[12px] py-3" style={{ color: 'var(--text-muted)' }}>加载关联工单中</div>
                ) : projectIssues.length === 0 ? (
                  <div className="p-4 text-center rounded-lg text-[12px]" style={{ background: 'var(--surface-raised)', border: '1px dashed var(--border-strong)', color: 'var(--text-muted)' }}>
                    暂无关联工单
                  </div>
                ) : (
                  <div className="rounded-lg overflow-hidden max-h-72 overflow-y-auto" style={{ border: '1px solid var(--border)', background: 'var(--surface-raised)' }}>
                    {projectIssues.map((iss, idx) => {
                      const p = priorityInfo(iss.priority);
                      return (
                        <button
                          key={iss.id}
                          type="button"
                          onClick={() => onSelectIssue?.(iss.id)}
                          className="w-full h-9 px-3 flex items-center gap-2.5 text-left text-[12px] cursor-pointer border-0"
                          style={{
                            borderTop: idx === 0 ? 'none' : '1px solid var(--border)',
                            background: 'transparent',
                            color: 'var(--text)',
                          }}
                          onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--surface-hover)')}
                          onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                        >
                          <span className="font-mono-id text-[11px] w-6 text-center shrink-0" style={{ color: p.color }} title={p.label}>{p.short}</span>
                          <span className="font-mono-id text-[11px] w-[90px] whitespace-nowrap shrink-0" style={{ color: 'var(--text-muted)' }}>{iss.identifier}</span>
                          <span className="w-2 h-2 rounded-full shrink-0" style={{ background: iss.state?.color || '#94a3b8' }} title={iss.state?.name} />
                          <span className="truncate flex-1">{iss.title}</span>
                          <span className="hidden sm:inline-block text-[11px] shrink-0" style={{ color: 'var(--text-secondary)' }}>{iss.state?.name || '—'}</span>
                          <span className="hidden md:block text-[11px] w-16 truncate text-right shrink-0" style={{ color: 'var(--text-muted)' }}>{iss.assignee?.name || '未指派'}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 里程碑 */}
              <div className="space-y-2.5 pt-4" style={{ borderTop: '1px solid var(--border)' }}>
                <div className="text-[13px] font-medium">阶段里程碑</div>
                {active.milestones.map((m) => (
                  <div key={m.id} className="h-9 px-3 rounded-lg flex items-center justify-between text-[13px]" style={{ background: 'var(--surface-raised)' }}>
                    <span>{m.name}</span>
                    <div className="flex items-center gap-3 text-[12px]" style={{ color: 'var(--text-muted)' }}>
                      <span className="font-mono-id">{m.targetDate || '未设日期'}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await api(`/api/milestones/${m.id}`, { method: 'DELETE' });
                          await load();
                        }}
                        className="bg-transparent border-0 cursor-pointer"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        删除
                      </button>
                    </div>
                  </div>
                ))}
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!msName.trim()) return;
                    await api(`/api/projects/${active.id}/milestones`, {
                      method: 'POST',
                      body: JSON.stringify({ name: msName.trim() }),
                    });
                    setMsName('');
                    await load();
                  }}
                  className="flex gap-2"
                >
                  <input value={msName} onChange={(e) => setMsName(e.target.value)} placeholder="新增里程碑名称" className="flex-1 h-8 px-2.5 rounded-md text-[12px]" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                  <button type="submit" className="h-8 px-3 rounded-md text-[12px] cursor-pointer" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border-strong)', color: 'var(--text)' }}>添加</button>
                </form>
              </div>

              {/* 进度更新与私有草稿 */}
              <div className="space-y-3 pt-4" style={{ borderTop: '1px solid var(--border)' }}>
                <div className="text-[13px] font-medium">项目进度更新</div>
                <textarea value={updateBody} onChange={(e) => setUpdateBody(e.target.value)} rows={3} placeholder="记录本周进展、风险或下一步" className="w-full p-2.5 rounded-lg text-[13px]" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      if (!updateBody.trim()) return;
                      await api(`/api/projects/${active.id}/updates`, {
                        method: 'POST',
                        body: JSON.stringify({ body: updateBody.trim(), health: 'onTrack' }),
                      });
                      setUpdateBody('');
                      const res = await api<{ nodes: Array<{ id: string; body: string; health: string; createdAt: string }> }>(`/api/projects/${active.id}/updates`);
                      setUpdates(res.nodes || []);
                    }}
                    className="h-8 px-3 rounded-md text-[12px] font-medium cursor-pointer"
                    style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}
                  >
                    发布更新
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api(`/api/projects/${active.id}/update-draft`, {
                        method: 'PUT',
                        body: JSON.stringify({ body: updateBody, health: 'onTrack' }),
                      });
                      setNotice('已保存为个人私有草稿');
                    }}
                    className="h-8 px-3 rounded-md text-[12px] cursor-pointer"
                    style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
                  >
                    存私有草稿
                  </button>
                </div>
                {updates.map((u) => (
                  <div key={u.id} className="p-3 rounded-lg text-[13px] space-y-1" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)' }}>
                    <div className="text-[11px] font-mono-id" style={{ color: 'var(--text-muted)' }}>
                      {formatShortDate(u.createdAt)} · {HEALTH_LABELS[u.health]?.label || u.health}
                    </div>
                    <div className="md-surface-nested">
                      <MarkdownContent content={u.body} compact />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="p-12 text-center rounded-xl text-[13px]" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
              请选择左侧项目查看详情
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============== 2. 迭代周期 ==============
export function CyclesPage({ teams }: { teams: TeamItem[] }) {
  const [cycles, setCycles] = useState<Array<{ id: string; teamId: string; number: number; name?: string; startsAt: string; endsAt: string }>>([]);
  const [teamId, setTeamId] = useState(teams[0]?.id || '');
  const [name, setName] = useState('');

  async function load() {
    const res = await api<{ nodes: Array<{ id: string; teamId: string; number: number; name?: string; startsAt: string; endsAt: string }> }>('/api/cycles');
    setCycles(res.nodes || []);
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="h-full flex flex-col">
      <div className="px-6 py-3 flex items-center justify-between" style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface)' }}>
        <h1 className="text-[15px] font-medium m-0">迭代周期</h1>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!teamId) return;
            await api('/api/cycles', { method: 'POST', body: JSON.stringify({ teamId, name: name.trim() || undefined }) });
            setName('');
            await load();
          }}
          className="flex gap-2"
        >
          <select value={teamId} onChange={(e) => setTeamId(e.target.value)} className="h-8 px-2 rounded-md text-[12px]" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="周期名称（可选）" className="h-8 px-2.5 rounded-md text-[12px]" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }} />
          <button type="submit" className="h-8 px-3 rounded-md text-[12px] font-medium cursor-pointer" style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}>手动创建</button>
        </form>
      </div>
      <div className="p-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {cycles.length === 0 ? (
          <div className="col-span-full py-12 text-center rounded-xl text-[13px]" style={{ background: 'var(--surface)', border: '1px dashed var(--border-strong)', color: 'var(--text-muted)' }}>
            暂无迭代周期，可手动创建（默认 14 天）
          </div>
        ) : (
          cycles.map((c) => {
            const t = teams.find((x) => x.id === c.teamId);
            return (
              <div key={c.id} className="p-4 rounded-xl space-y-1.5" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[14px]">{c.name || `周期 ${c.number}`}</span>
                  <span className="font-mono-id text-[11px]" style={{ color: 'var(--text-muted)' }}>{t?.key || ''} #{c.number}</span>
                </div>
                <div className="text-[12px] font-mono-id" style={{ color: 'var(--text-secondary)' }}>
                  {formatShortDate(c.startsAt)} 至 {formatShortDate(c.endsAt)}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

// ============== 3. 文档库 ==============
interface DocItem {
  id: string;
  title: string;
  content: string;
  pinned: boolean;
  personal: boolean;
  trashedAt?: string | null;
  updatedAt: string;
}

export function DocumentsPage() {
  const [docs, setDocs] = useState<DocItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [showTrashed, setShowTrashed] = useState(false);
  const [savedTip, setSavedTip] = useState('');
  const [docMode, setDocMode] = useState<'view' | 'edit'>('view');
  const [editTab, setEditTab] = useState<'edit' | 'preview'>('edit');

  async function load() {
    const res = await api<{ nodes: DocItem[] }>(`/api/documents?includeTrashed=${showTrashed}`);
    const list = showTrashed ? res.nodes : res.nodes.filter((d) => !d.trashedAt);
    setDocs(list);
    if (!activeId && list[0]) {
      setActiveId(list[0].id);
      setTitle(list[0].title);
      setContent(list[0].content);
    }
  }

  useEffect(() => {
    load();
  }, [showTrashed]);

  const active = docs.find((d) => d.id === activeId);

  return (
    <div className="h-full flex flex-col">
      <div className="px-6 py-3 flex items-center justify-between" style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface)' }}>
        <div className="flex items-center gap-3">
          <h1 className="text-[15px] font-medium m-0">文档库</h1>
          <label className="text-[12px] flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
            <input type="checkbox" checked={showTrashed} onChange={(e) => setShowTrashed(e.target.checked)} />
            显示回收站
          </label>
          {savedTip && <span className="text-[12px]" style={{ color: 'var(--success)' }}>{savedTip}</span>}
        </div>
        <button
          type="button"
          onClick={async () => {
            const doc = await api<DocItem>('/api/documents', {
              method: 'POST',
              body: JSON.stringify({ title: '新文档', content: '' }),
            });
            await load();
            setActiveId(doc.id);
            setTitle(doc.title);
            setContent(doc.content);
            setDocMode('edit');
            setEditTab('edit');
          }}
          className="h-8 px-3 rounded-md text-[12px] font-medium flex items-center gap-1 cursor-pointer"
          style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}
        >
          <Plus size={14} />新建文档
        </button>
      </div>

      <div className="flex-1 flex overflow-hidden">
        <div className="w-64 shrink-0 overflow-y-auto p-3 space-y-1" style={{ borderRight: '1px solid var(--border)', background: 'var(--surface)' }}>
          {docs.length === 0 ? (
            <div className="p-4 text-[12px] text-center" style={{ color: 'var(--text-muted)' }}>暂无文档</div>
          ) : (
            docs.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => {
                  setActiveId(d.id);
                  setTitle(d.title);
                  setContent(d.content);
                  setDocMode('view');
                  setEditTab('edit');
                }}
                className="w-full h-8 px-2.5 rounded-md flex items-center gap-2 text-left text-[13px] cursor-pointer border-0"
                style={{
                  background: d.id === activeId ? 'var(--accent-soft)' : 'transparent',
                  color: d.id === activeId ? 'var(--accent)' : 'var(--text)',
                }}
              >
                {d.pinned ? <Pin size={13} /> : <FileText size={13} />}
                <span className="truncate flex-1">{d.title}</span>
              </button>
            ))
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {active ? (
            <div className="max-w-3xl space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  readOnly={docMode === 'view'}
                  className="flex-1 min-w-[200px] text-[20px] font-medium bg-transparent border-0 outline-none"
                  style={{ color: 'var(--text)' }}
                />
                {docMode === 'edit' && (
                  <div className="flex gap-0.5 p-0.5 rounded-md" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)' }}>
                    {(['edit', 'preview'] as const).map((tabId) => (
                      <button
                        key={tabId}
                        type="button"
                        onClick={() => setEditTab(tabId)}
                        className="text-[11px] px-2 py-0.5 rounded cursor-pointer border-0"
                        style={{
                          background: editTab === tabId ? 'var(--surface)' : 'transparent',
                          color: editTab === tabId ? 'var(--text)' : 'var(--text-muted)',
                        }}
                      >
                        {tabId === 'edit' ? '编辑' : '预览'}
                      </button>
                    ))}
                  </div>
                )}
                {docMode === 'view' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setDocMode('edit');
                      setEditTab('edit');
                    }}
                    className="h-8 px-3 rounded-md text-[12px] flex items-center gap-1 cursor-pointer"
                    style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
                  >
                    <Pencil size={13} />编辑
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setTitle(active.title);
                        setContent(active.content);
                        setDocMode('view');
                        setEditTab('edit');
                      }}
                      className="h-8 px-3 rounded-md text-[12px] cursor-pointer"
                      style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api(`/api/documents/${active.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ title, content }),
                        });
                        setSavedTip('已保存');
                        setTimeout(() => setSavedTip(''), 1400);
                        setDocMode('view');
                        setEditTab('edit');
                        await load();
                      }}
                      className="h-8 px-3 rounded-md text-[12px] font-medium cursor-pointer"
                      style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}
                    >
                      保存
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    await api(`/api/documents/${active.id}`, {
                      method: 'PATCH',
                      body: JSON.stringify({ pinned: !active.pinned }),
                    });
                    await load();
                  }}
                  className="h-8 px-2.5 rounded-md text-[12px] cursor-pointer"
                  style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
                >
                  {active.pinned ? '取消置顶' : '置顶'}
                </button>
                {active.trashedAt ? (
                  <button
                    type="button"
                    onClick={async () => {
                      await api(`/api/documents/${active.id}/restore`, { method: 'POST' });
                      await load();
                    }}
                    className="h-8 px-2.5 rounded-md text-[12px] flex items-center gap-1 cursor-pointer"
                    style={{ background: 'var(--accent-soft)', color: 'var(--accent)', border: 'none' }}
                  >
                    <RotateCcw size={13} />恢复
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      await api(`/api/documents/${active.id}`, { method: 'DELETE' });
                      setActiveId(null);
                      await load();
                    }}
                    className="h-8 px-2.5 rounded-md cursor-pointer"
                    style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-muted)' }}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
              {docMode === 'view' ? (
                <div
                  className="p-6 rounded-xl min-h-[240px]"
                  style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
                >
                  {content && content.trim() ? (
                    <MarkdownContent content={content} />
                  ) : (
                    <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>文档暂无正文，点击右上角“编辑”开始撰写（支持 Markdown）</div>
                  )}
                </div>
              ) : editTab === 'edit' ? (
                <textarea
                  autoFocus
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  rows={20}
                  placeholder="使用 Markdown 编写文档内容"
                  className="w-full p-4 rounded-xl text-[13px] font-mono-id leading-relaxed resize-y"
                  style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }}
                />
              ) : (
                <div
                  className="p-6 rounded-xl min-h-[240px]"
                  style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
                >
                  {content && content.trim() ? (
                    <MarkdownContent content={content} />
                  ) : (
                    <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>暂无预览内容</div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="py-20 text-center text-[13px]" style={{ color: 'var(--text-muted)' }}>请选择或新建一篇文档</div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============== 4. 标签 / 模板 / 自定义视图 / 主页资源 ==============
export function CatalogPage({ onChanged }: { onChanged?: () => void }) {
  const [tab, setTab] = useState<'labels' | 'templates' | 'views' | 'resources'>('labels');
  const [labelScope, setLabelScope] = useState<'issue' | 'project' | 'initiative'>('issue');
  const [labels, setLabels] = useState<LabelItem[]>([]);
  const [newLabelName, setNewLabelName] = useState('');
  const [newLabelColor, setNewLabelColor] = useState('#6366f1');
  const [templates, setTemplates] = useState<Array<{ id: string; name: string; scope: string }>>([]);
  const [views, setViews] = useState<Array<{ id: string; name: string; targetType: string }>>([]);
  const [resources, setResources] = useState<Array<{ id: string; name: string; type: string; url?: string | null }>>([]);
  const [itemName, setItemName] = useState('');
  const [itemUrl, setItemUrl] = useState('');

  async function loadAll() {
    const [lb, tp, vw, rs] = await Promise.all([
      api<{ nodes: LabelItem[] }>(`/api/labels/${labelScope}?includeRetired=true`),
      api<{ nodes: Array<{ id: string; name: string; scope: string }> }>('/api/templates/issue'),
      api<{ nodes: Array<{ id: string; name: string; targetType: string }> }>('/api/views/issue'),
      api<{ nodes: Array<{ id: string; name: string; type: string; url?: string | null }> }>('/api/resources/workspace'),
    ]);
    setLabels(lb.nodes || []);
    setTemplates(tp.nodes || []);
    setViews(vw.nodes || []);
    setResources(rs.nodes || []);
  }

  useEffect(() => {
    loadAll();
  }, [labelScope]);

  return (
    <div className="h-full flex flex-col">
      <div className="px-6 py-3 flex items-center gap-4" style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface)' }}>
        <h1 className="text-[15px] font-medium m-0">标签、模板与视图</h1>
        <div className="flex gap-1">
          {[
            { id: 'labels', label: '三套标签' },
            { id: 'templates', label: '模板' },
            { id: 'views', label: '自定义视图' },
            { id: 'resources', label: '工作区主页资源' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className="h-7 px-3 rounded-md text-[12px] cursor-pointer border-0"
              style={{
                background: tab === t.id ? 'var(--accent-soft)' : 'transparent',
                color: tab === t.id ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-auto p-6 max-w-4xl space-y-5">
        {tab === 'labels' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {(['issue', 'project', 'initiative'] as const).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => setLabelScope(sc)}
                  className="h-8 px-3 rounded-md text-[12px] cursor-pointer"
                  style={{
                    background: labelScope === sc ? 'var(--surface)' : 'var(--surface-raised)',
                    border: `1px solid ${labelScope === sc ? 'var(--accent)' : 'var(--border)'}`,
                    color: 'var(--text)',
                  }}
                >
                  {sc === 'issue' ? '工单标签' : sc === 'project' ? '项目标签' : '倡议标签'}
                </button>
              ))}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newLabelName.trim()) return;
                  await api(`/api/labels/${labelScope}`, {
                    method: 'POST',
                    body: JSON.stringify({ name: newLabelName.trim(), color: newLabelColor }),
                  });
                  setNewLabelName('');
                  await loadAll();
                  onChanged?.();
                }}
                className="flex gap-2 ml-auto"
              >
                <input type="color" value={newLabelColor} onChange={(e) => setNewLabelColor(e.target.value)} className="w-8 h-8 rounded border-0 cursor-pointer" />
                <input value={newLabelName} onChange={(e) => setNewLabelName(e.target.value)} placeholder="新标签名" className="h-8 px-2.5 rounded-md text-[12px]" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                <button type="submit" className="h-8 px-3 rounded-md text-[12px] font-medium cursor-pointer" style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}>添加</button>
              </form>
            </div>
            <div className="rounded-xl overflow-hidden" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              {labels.length === 0 ? (
                <div className="p-8 text-center text-[12px]" style={{ color: 'var(--text-muted)' }}>暂无标签</div>
              ) : (
                labels.map((l, idx) => (
                  <div key={l.id} className="h-10 px-4 flex items-center justify-between text-[13px]" style={{ borderTop: idx === 0 ? 'none' : '1px solid var(--border)', opacity: l.retiredAt ? 0.55 : 1 }}>
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ background: l.color }} />
                      <span>{l.name}</span>
                      {l.retiredAt && <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>（已停用，保留历史关联）</span>}
                    </div>
                    <div className="flex gap-2 text-[12px]">
                      <button
                        type="button"
                        onClick={async () => {
                          await api(`/api/labels/${labelScope}/${l.id}/${l.retiredAt ? 'restore' : 'retire'}`, { method: 'POST' });
                          await loadAll();
                          onChanged?.();
                        }}
                        className="bg-transparent border-0 cursor-pointer"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {l.retiredAt ? '恢复' : '停用'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api(`/api/labels/${labelScope}/${l.id}`, { method: 'DELETE' });
                          await loadAll();
                          onChanged?.();
                        }}
                        className="bg-transparent border-0 cursor-pointer"
                        style={{ color: 'var(--danger)' }}
                      >
                        删除
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'templates' && (
          <div className="space-y-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!itemName.trim()) return;
                await api('/api/templates/issue', { method: 'POST', body: JSON.stringify({ name: itemName.trim() }) });
                setItemName('');
                await loadAll();
              }}
              className="flex gap-2"
            >
              <input value={itemName} onChange={(e) => setItemName(e.target.value)} placeholder="新建工单模板名称" className="h-8 px-2.5 rounded-md text-[12px] w-64" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }} />
              <button type="submit" className="h-8 px-3 rounded-md text-[12px] font-medium cursor-pointer" style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}>创建</button>
            </form>
            <div className="rounded-xl overflow-hidden" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              {templates.length === 0 ? (
                <div className="p-8 text-center text-[12px]" style={{ color: 'var(--text-muted)' }}>暂无工单模板</div>
              ) : (
                templates.map((t, i) => (
                  <div key={t.id} className="h-10 px-4 flex items-center justify-between text-[13px]" style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border)' }}>
                    <span>{t.name}</span>
                    <button type="button" onClick={async () => { await api(`/api/templates/issue/${t.id}`, { method: 'DELETE' }); await loadAll(); }} className="text-[12px] bg-transparent border-0 cursor-pointer" style={{ color: 'var(--text-muted)' }}>删除</button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'views' && (
          <div className="rounded-xl overflow-hidden" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
            {views.length === 0 ? (
              <div className="p-8 text-center text-[12px]" style={{ color: 'var(--text-muted)' }}>可在工单中心点击“存视图”创建自定义视图</div>
            ) : (
              views.map((v, i) => (
                <div key={v.id} className="h-10 px-4 flex items-center justify-between text-[13px]" style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border)' }}>
                  <span>{v.name}</span>
                  <button type="button" onClick={async () => { await api(`/api/views/issue/${v.id}`, { method: 'DELETE' }); await loadAll(); }} className="text-[12px] bg-transparent border-0 cursor-pointer" style={{ color: 'var(--danger)' }}>删除</button>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'resources' && (
          <div className="space-y-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!itemName.trim()) return;
                await api('/api/resources/workspace', {
                  method: 'POST',
                  body: JSON.stringify({ type: itemUrl ? 'link' : 'folder', name: itemName.trim(), url: itemUrl || undefined }),
                });
                setItemName('');
                setItemUrl('');
                await loadAll();
              }}
              className="flex flex-wrap gap-2"
            >
              <input value={itemName} onChange={(e) => setItemName(e.target.value)} placeholder="文件夹或链接名称" className="h-8 px-2.5 rounded-md text-[12px] w-48" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }} />
              <input value={itemUrl} onChange={(e) => setItemUrl(e.target.value)} placeholder="链接地址（留空则建文件夹）" className="h-8 px-2.5 rounded-md text-[12px] w-64" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }} />
              <button type="submit" className="h-8 px-3 rounded-md text-[12px] font-medium cursor-pointer" style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}>添加</button>
            </form>
            <div className="rounded-xl overflow-hidden" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              {resources.length === 0 ? (
                <div className="p-8 text-center text-[12px]" style={{ color: 'var(--text-muted)' }}>暂无工作区主页资源</div>
              ) : (
                resources.map((r, i) => (
                  <div key={r.id} className="h-10 px-4 flex items-center justify-between text-[13px]" style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border)' }}>
                    <div className="flex items-center gap-2">
                      {r.type === 'folder' ? <Folder size={14} style={{ color: 'var(--text-muted)' }} /> : <LinkIcon size={14} style={{ color: 'var(--text-muted)' }} />}
                      {r.url ? <a href={r.url} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>{r.name}</a> : <span>{r.name}</span>}
                    </div>
                    <button type="button" onClick={async () => { await api(`/api/resources/workspace/${r.id}`, { method: 'DELETE' }); await loadAll(); }} className="text-[12px] bg-transparent border-0 cursor-pointer" style={{ color: 'var(--text-muted)' }}>移除</button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
