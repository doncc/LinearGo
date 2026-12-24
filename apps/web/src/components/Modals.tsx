/**
 * 新建工单弹窗（快捷键 C）与全局搜索命令面板（快捷键 Ctrl/Cmd + K）
 */
import { useEffect, useState } from 'react';
import { FileText, Search, Target, Users, X, CircleDot } from 'lucide-react';
import { api, PRIORITY_OPTIONS, type LabelItem, type TeamItem, type UserItem } from '../lib/api';
import { MarkdownContent } from './MarkdownContent';

export function CreateIssueModal({
  open,
  onClose,
  teams,
  users,
  projects,
  issueLabels,
  defaultTeamId,
  defaultProjectId,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  teams: TeamItem[];
  users: UserItem[];
  projects: Array<{ id: string; name: string }>;
  issueLabels: LabelItem[];
  defaultTeamId?: string;
  defaultProjectId?: string;
  onCreated: () => void;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [descTab, setDescTab] = useState<'edit' | 'preview'>('edit');
  const [teamId, setTeamId] = useState(defaultTeamId || teams[0]?.id || '');
  const [stateId, setStateId] = useState('');
  const [priority, setPriority] = useState(0);
  const [assigneeId, setAssigneeId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [selectedLabels, setSelectedLabels] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setTeamId(defaultTeamId || teams[0]?.id || '');
      setProjectId(defaultProjectId || '');
      setDescTab('edit');
      setError('');
    }
  }, [open, defaultTeamId, defaultProjectId, teams]);

  if (!open) return null;

  const activeTeam = teams.find((t) => t.id === teamId) || teams[0];
  const noTeamAssigned = teams.length === 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (noTeamAssigned) {
      setError('当前账号尚未被分配到任何团队，无法新建工单');
      return;
    }
    if (!title.trim()) {
      setError('请填写工单标题');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await api('/api/issues', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          description: description || undefined,
          team: teamId ? { id: teamId } : undefined,
          state: stateId ? { id: stateId } : undefined,
          priority,
          assignee: assigneeId ? { id: assigneeId } : undefined,
          project: projectId ? { id: projectId } : undefined,
          labels: selectedLabels.map((id) => ({ id })),
        }),
      });
      setTitle('');
      setDescription('');
      setStateId('');
      setPriority(0);
      setAssigneeId('');
      setProjectId('');
      setSelectedLabels([]);
      onCreated();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] p-4"
      style={{ background: 'rgba(0,0,0,0.45)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-[600px] rounded-xl overflow-hidden"
        style={{ background: 'var(--surface)', border: '1px solid var(--border-strong)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 h-12" style={{ borderBottom: '1px solid var(--border)' }}>
          <span className="text-[13px] font-medium">新建工单</span>
          <button type="button" onClick={onClose} className="p-1 rounded hover:opacity-80 cursor-pointer" style={{ color: 'var(--text-muted)', background: 'transparent', border: 'none' }}>
            <X size={16} />
          </button>
        </div>

        <form onSubmit={submit} className="p-5 space-y-4">
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="工单标题"
            className="w-full text-[16px] font-medium bg-transparent border-0 outline-none"
            style={{ color: 'var(--text)' }}
          />
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <div className="flex gap-0.5 p-0.5 rounded-md" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)' }}>
                {(['edit', 'preview'] as const).map((tabId) => (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => setDescTab(tabId)}
                    className="text-[11px] px-2 py-0.5 rounded cursor-pointer border-0"
                    style={{
                      background: descTab === tabId ? 'var(--surface)' : 'transparent',
                      color: descTab === tabId ? 'var(--text)' : 'var(--text-muted)',
                    }}
                  >
                    {tabId === 'edit' ? '编辑' : '预览'}
                  </button>
                ))}
              </div>
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>支持 Markdown</span>
            </div>
            {descTab === 'edit' ? (
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="补充说明（支持 Markdown）"
                rows={4}
                className="w-full p-3 rounded-lg text-[13px] resize-y"
                style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
              />
            ) : (
              <div
                className="p-3 rounded-lg min-h-[100px] max-h-[240px] overflow-auto md-surface-nested"
                style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)' }}
              >
                {description.trim() ? (
                  <MarkdownContent content={description} compact />
                ) : (
                  <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>暂无预览内容</div>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <select
              value={teamId}
              onChange={(e) => {
                setTeamId(e.target.value);
                setStateId('');
              }}
              className="h-8 px-2.5 rounded-md text-[12px]"
              style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
            >
              {teams.map((t) => (
                <option key={t.id} value={t.id}>{t.key} · {t.name}</option>
              ))}
            </select>

            <select
              value={stateId}
              onChange={(e) => setStateId(e.target.value)}
              className="h-8 px-2.5 rounded-md text-[12px]"
              style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
            >
              <option value="">默认状态</option>
              {(activeTeam?.states || []).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>

            <select
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value))}
              className="h-8 px-2.5 rounded-md text-[12px]"
              style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
            >
              {PRIORITY_OPTIONS.map((p) => (
                <option key={p.value} value={p.value}>{p.label}</option>
              ))}
            </select>

            <select
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              className="h-8 px-2.5 rounded-md text-[12px]"
              style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
            >
              <option value="">未指派</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </select>

            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="h-8 px-2.5 rounded-md text-[12px]"
              style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
            >
              <option value="">不关联项目</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>

          {issueLabels.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {issueLabels.filter((l) => !l.retiredAt).map((l) => {
                const active = selectedLabels.includes(l.id);
                return (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() =>
                      setSelectedLabels((prev) =>
                        prev.includes(l.id) ? prev.filter((x) => x !== l.id) : [...prev, l.id]
                      )
                    }
                    className="h-6 px-2 rounded-md text-[12px] flex items-center gap-1.5 cursor-pointer"
                    style={{
                      background: active ? 'var(--accent-soft)' : 'var(--surface-raised)',
                      border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                      color: active ? 'var(--accent)' : 'var(--text-secondary)',
                    }}
                  >
                    <span className="w-2 h-2 rounded-full" style={{ background: l.color }} />
                    {l.name}
                  </button>
                );
              })}
            </div>
          )}

          {noTeamAssigned && (
            <div
              className="text-[12px] px-3 py-2 rounded-md"
              style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
            >
              当前账号尚未被分配到任何团队，无法新建工单，请联系管理员分配团队。
            </div>
          )}

          {error && <div className="text-[12px]" style={{ color: 'var(--danger)' }}>{error}</div>}

          <div className="flex justify-end gap-2 pt-2" style={{ borderTop: '1px solid var(--border)' }}>
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded-lg text-[13px] cursor-pointer"
              style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting || noTeamAssigned}
              className="h-8 px-4 rounded-lg text-[13px] font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}
            >
              {submitting ? '创建中' : '创建工单'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function CommandPalette({
  open,
  onClose,
  onNavigate,
  onOpenIssue,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (path: string) => void;
  onOpenIssue: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<Array<{ type: string; id: string; title: string; subtitle?: string }>>([]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const timer = setTimeout(() => {
      api<{ items: Array<{ type: string; id: string; title: string; subtitle?: string }> }>(
        `/api/search?q=${encodeURIComponent(query)}`
      )
        .then((res) => {
          if (alive) setItems(res.items || []);
        })
        .catch(() => {});
    }, 120);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, open]);

  if (!open) return null;

  const quickNav = [
    { label: '工单中心', path: '/issues' },
    { label: '项目与里程碑', path: '/projects' },
    { label: '文档库', path: '/documents' },
    { label: '收件箱与提醒', path: '/inbox' },
    { label: 'MCP 密钥与迁移中心', path: '/admin' },
  ].filter((x) => !query || x.label.includes(query));

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] p-4"
      style={{ background: 'rgba(0,0,0,0.45)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-[540px] rounded-xl overflow-hidden"
        style={{ background: 'var(--surface)', border: '1px solid var(--border-strong)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 h-12" style={{ borderBottom: '1px solid var(--border)' }}>
          <Search size={15} style={{ color: 'var(--text-muted)' }} />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索工单、项目、文档或跳转页面"
            className="flex-1 bg-transparent border-0 outline-none text-[13px]"
            style={{ color: 'var(--text)' }}
          />
          <span className="keycap">Esc</span>
        </div>

        <div className="max-h-[380px] overflow-auto p-2 space-y-2">
          {quickNav.length > 0 && (
            <div>
              <div className="px-2 py-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>快速跳转</div>
              {quickNav.map((n) => (
                <button
                  key={n.path}
                  type="button"
                  onClick={() => {
                    onNavigate(n.path);
                    onClose();
                  }}
                  className="w-full h-8 px-2 rounded-md text-left text-[13px] hover:opacity-90 cursor-pointer flex items-center gap-2"
                  style={{ background: 'transparent', border: 'none', color: 'var(--text)' }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--surface-hover)')}
                  onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                >
                  <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--accent)' }} />
                  {n.label}
                </button>
              ))}
            </div>
          )}

          <div>
            <div className="px-2 py-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              搜索结果（{items.length}）
            </div>
            {items.length === 0 ? (
              <div className="px-2 py-6 text-center text-[12px]" style={{ color: 'var(--text-muted)' }}>
                未找到匹配项
              </div>
            ) : (
              items.slice(0, 15).map((it) => {
                const Icon =
                  it.type === 'Issue' ? CircleDot : it.type === 'Project' ? Target : it.type === 'Document' ? FileText : Users;
                return (
                  <button
                    key={`${it.type}-${it.id}`}
                    type="button"
                    onClick={() => {
                      if (it.type === 'Issue') onOpenIssue(it.id);
                      else if (it.type === 'Project') onNavigate('/projects');
                      else if (it.type === 'Document') onNavigate('/documents');
                      else onNavigate('/issues');
                      onClose();
                    }}
                    className="w-full h-8 px-2 rounded-md text-left text-[13px] cursor-pointer flex items-center gap-2"
                    style={{ background: 'transparent', border: 'none', color: 'var(--text)' }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--surface-hover)')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                  >
                    <Icon size={14} style={{ color: 'var(--text-muted)' }} />
                    <span className="truncate flex-1">{it.title}</span>
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{it.type}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
