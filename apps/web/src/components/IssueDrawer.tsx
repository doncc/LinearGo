/**
 * 右侧可收起工单详情抽屉
 * 支持：原地编辑标题与 Markdown 描述、改属性、子工单、评论串（标记已解决）、附件上传、提醒、审计动态、回收站删除/恢复。
 */
import { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Paperclip,
  Pencil,
  Plus,
  Reply,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  api,
  formatShortDate,
  PRIORITY_OPTIONS,
  type IssueItem,
  type LabelItem,
  type TeamItem,
  type UserItem,
} from '../lib/api';
import {
  buildCommentThread,
  filterSelectableIssueLabels,
  formatIssueActivitySummary,
} from '../lib/issueDisplayHelper';
import { MarkdownContent } from './MarkdownContent';

interface DetailedIssue extends IssueItem {
  children: IssueItem[];
  comments: Array<{
    id: string;
    parentId?: string | null;
    body: string;
    resolved: boolean;
    createdAt: string;
    author: UserItem | null;
  }>;
  activity: Array<{
    id: string;
    action: string;
    channel: string;
    createdAt: string;
    actor: UserItem | null;
    changes: Record<string, unknown>;
    description?: string;
  }>;
}

const DEFAULT_DRAWER_WIDTH = 460;
const MIN_DRAWER_WIDTH = 360;
const MAX_DRAWER_WIDTH = 1280;
const DRAWER_WIDTH_STORAGE_KEY = 'lineargo_drawer_width';

function readStoredDrawerWidth(): number {
  try {
    const raw = window.localStorage.getItem(DRAWER_WIDTH_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_DRAWER_WIDTH;
  } catch {
    return DEFAULT_DRAWER_WIDTH;
  }
}

function clampDrawerWidth(width: number, viewportWidth: number): number {
  if (viewportWidth < 640) return viewportWidth;
  const maxWidth = Math.max(MIN_DRAWER_WIDTH, Math.min(MAX_DRAWER_WIDTH, viewportWidth - 120));
  return Math.min(Math.max(Math.round(width), MIN_DRAWER_WIDTH), maxWidth);
}

export function IssueDrawer({
  issueId,
  teams,
  users,
  projects,
  issueLabels,
  onClose,
  onChanged,
  onOpenIssue,
}: {
  issueId: string | null;
  teams: TeamItem[];
  users: UserItem[];
  projects: Array<{ id: string; name: string }>;
  issueLabels: LabelItem[];
  onClose: () => void;
  onChanged: () => void;
  onOpenIssue: (id: string) => void;
}) {
  const [detail, setDetail] = useState<DetailedIssue | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [titleDraft, setTitleDraft] = useState('');
  const [descDraft, setDescDraft] = useState('');
  const [editingDesc, setEditingDesc] = useState(false);
  const [descTab, setDescTab] = useState<'edit' | 'preview'>('edit');
  const [commentText, setCommentText] = useState('');
  const [commentTab, setCommentTab] = useState<'edit' | 'preview'>('edit');
  const [replyTo, setReplyTo] = useState<{ id: string; authorName: string } | null>(null);
  const [labelMenuOpen, setLabelMenuOpen] = useState(false);
  const [subTitle, setSubTitle] = useState('');
  const [remindAt, setRemindAt] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saveTip, setSaveTip] = useState('');
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window === 'undefined' ? 1440 : window.innerWidth));
  const [drawerWidth, setDrawerWidth] = useState(() => readStoredDrawerWidth());
  const [resizing, setResizing] = useState(false);
  const latestWidthRef = useRef(drawerWidth);
  const labelMenuRef = useRef<HTMLDivElement | null>(null);
  const commentInputRef = useRef<HTMLTextAreaElement | null>(null);

  async function load() {
    if (!issueId) return;
    setLoading(true);
    setError('');
    try {
      const res = await api<DetailedIssue>(`/api/issues/${encodeURIComponent(issueId)}`);
      setDetail(res);
      setTitleDraft(res.title);
      setDescDraft(res.description || '');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setEditingDesc(false);
    setDescTab('edit');
    setCommentTab('edit');
    setReplyTo(null);
    setLabelMenuOpen(false);
    load();
  }, [issueId]);

  useEffect(() => {
    if (!labelMenuOpen) return;
    function handleOutside(e: MouseEvent) {
      if (labelMenuRef.current && !labelMenuRef.current.contains(e.target as Node)) {
        setLabelMenuOpen(false);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        // 捕获阶段拦截 Escape，避免同时触发全局监听把整张抽屉一并关掉
        e.preventDefault();
        e.stopPropagation();
        setLabelMenuOpen(false);
      }
    }
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc, true);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc, true);
    };
  }, [labelMenuOpen]);

  useEffect(() => {
    function handleResize() {
      setViewportWidth(window.innerWidth);
    }
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  if (!issueId) return null;

  const isMobile = viewportWidth < 640;
  const effectiveWidth = clampDrawerWidth(drawerWidth, viewportWidth);
  const isWide = !isMobile && effectiveWidth >= 720;

  function persistWidth(next: number) {
    try {
      window.localStorage.setItem(DRAWER_WIDTH_STORAGE_KEY, String(next));
    } catch {
      /* 隐私模式或禁用存储时忽略 */
    }
  }

  function handleResizeStart(e: React.PointerEvent<HTMLDivElement>) {
    if (isMobile || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = effectiveWidth;
    latestWidthRef.current = startWidth;
    setResizing(true);

    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: PointerEvent) => {
      // 向左拖拽 clientX 变小，抽屉宽度相应增加
      const next = clampDrawerWidth(startWidth + (startX - ev.clientX), window.innerWidth);
      latestWidthRef.current = next;
      setDrawerWidth(next);
    };

    const onFinish = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onFinish);
      window.removeEventListener('pointercancel', onFinish);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      setResizing(false);
      persistWidth(latestWidthRef.current);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onFinish);
    window.addEventListener('pointercancel', onFinish);
  }

  async function patchIssue(patch: Record<string, unknown>): Promise<boolean> {
    if (!detail) return false;
    setError('');
    try {
      await api(`/api/issues/${detail.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setSaveTip('已保存');
      setTimeout(() => setSaveTip(''), 1400);
      await load();
      onChanged();
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    }
  }

  async function submitComment() {
    if (!detail || !commentText.trim()) return;
    try {
      await api(`/api/issues/${detail.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({
          body: commentText.trim(),
          ...(replyTo ? { parentId: replyTo.id } : {}),
        }),
      });
      setCommentText('');
      setCommentTab('edit');
      setReplyTo(null);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function toggleIssueLabel(labelId: string, currentlyAttached: boolean) {
    // 走增量增删接口，避免并发编辑覆盖其他标签
    await patchIssue({
      labels: [{ type: currentlyAttached ? 'remove' : 'add', ids: [labelId] }],
    });
  }

  function startReply(commentId: string, authorName: string) {
    setReplyTo({ id: commentId, authorName });
    setCommentTab('edit');
    requestAnimationFrame(() => {
      commentInputRef.current?.focus();
    });
  }

  async function handleComment(e: React.FormEvent) {
    e.preventDefault();
    await submitComment();
  }

  async function handleCreateSubIssue(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !subTitle.trim()) return;
    try {
      await api('/api/issues', {
        method: 'POST',
        body: JSON.stringify({
          title: subTitle.trim(),
          team: { id: detail.teamId },
          parent: { id: detail.id },
        }),
      });
      setSubTitle('');
      await load();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleFileUpload(file: File) {
    if (!detail) return;
    setUploading(true);
    setError('');
    try {
      const prep = await api<{ uploadUrl: string; assetUrl: string; headers: Record<string, string> }>(
        '/api/files/prepare',
        {
          method: 'POST',
          body: JSON.stringify({
            filename: file.name,
            contentType: file.type || 'application/octet-stream',
            size: file.size,
          }),
        }
      );
      const putRes = await fetch(prep.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
        body: file,
      });
      if (!putRes.ok) throw new Error('文件上传失败');
      await api('/api/attachments', {
        method: 'POST',
        body: JSON.stringify({
          issue: { id: detail.id },
          assetUrl: prep.assetUrl,
          title: file.name,
        }),
      });
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function handleSetReminder() {
    if (!detail || !remindAt) return;
    try {
      await api('/api/reminders', {
        method: 'POST',
        body: JSON.stringify({
          entity: { type: 'Issue', id: detail.id },
          remindAt: new Date(remindAt).toISOString(),
          comment: `提醒处理 ${detail.identifier}`,
        }),
      });
      setRemindAt('');
      setSaveTip('已设提醒');
      setTimeout(() => setSaveTip(''), 1400);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const team = teams.find((t) => t.id === detail?.teamId);

  return (
    <aside
      className="fixed top-0 right-0 bottom-0 z-40 flex flex-col max-w-full"
      style={{
        width: isMobile ? '100%' : `${effectiveWidth}px`,
        background: 'var(--surface)',
        borderLeft: '1px solid var(--border-strong)',
        boxShadow: isWide || resizing ? '-8px 0 24px rgba(0, 0, 0, 0.08)' : undefined,
      }}
    >
      {/* 左侧拖拽调宽手柄 */}
      {!isMobile && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整抽屉宽度"
          title="向左拖拽加宽抽屉（双击恢复默认宽度）"
          data-resizing={resizing ? 'true' : 'false'}
          onPointerDown={handleResizeStart}
          onDoubleClick={() => {
            setDrawerWidth(DEFAULT_DRAWER_WIDTH);
            latestWidthRef.current = DEFAULT_DRAWER_WIDTH;
            persistWidth(DEFAULT_DRAWER_WIDTH);
          }}
          className="drawer-resize-handle"
        />
      )}

      {/* 顶栏 */}
      <div className="h-12 px-4 flex items-center justify-between shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono-id text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
            {detail?.identifier || '...'}
          </span>
          {detail?.previousIdentifiers && detail.previousIdentifiers.length > 0 && (
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              原编号：{detail.previousIdentifiers.join(', ')}
            </span>
          )}
          {saveTip && <span className="text-[11px]" style={{ color: 'var(--success)' }}>{saveTip}</span>}
        </div>
        <div className="flex items-center gap-1">
          {detail && !detail.trashedAt && (
            <button
              type="button"
              title="移入回收站"
              onClick={async () => {
                await api(`/api/issues/${detail.id}`, { method: 'DELETE' });
                await load();
                onChanged();
              }}
              className="w-7 h-7 rounded-md flex items-center justify-center cursor-pointer"
              style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)' }}
            >
              <Trash2 size={15} />
            </button>
          )}
          {detail && detail.trashedAt && (
            <button
              type="button"
              onClick={async () => {
                await api(`/api/issues/${detail.id}/restore`, { method: 'POST' });
                await load();
                onChanged();
              }}
              className="h-7 px-2 rounded-md text-[12px] flex items-center gap-1 cursor-pointer"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent)', border: 'none' }}
            >
              <RotateCcw size={13} />
              恢复
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-md flex items-center justify-center cursor-pointer"
            style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)' }}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* 内容 */}
      <div className="flex-1 min-w-0 overflow-y-auto p-5 space-y-5">
        {loading && !detail && (
          <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>加载工单详情中</div>
        )}
        {error && (
          <div className="text-[12px] px-3 py-2 rounded-lg" style={{ background: 'rgba(220,38,38,0.08)', color: 'var(--danger)' }}>
            {error}
          </div>
        )}

        {detail && (
          <>
            {detail.trashedAt && (
              <div className="text-[12px] px-3 py-2 rounded-lg" style={{ background: 'rgba(217,119,6,0.1)', color: 'var(--warning)' }}>
                此工单已在回收站中，可点击右上角“恢复”。
              </div>
            )}

            <textarea
              value={titleDraft}
              rows={2}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => {
                if (titleDraft.trim() && titleDraft.trim() !== detail.title) {
                  patchIssue({ title: titleDraft.trim() });
                }
              }}
              className="w-full text-[16px] font-medium leading-snug bg-transparent border-0 outline-none resize-none"
              style={{ color: 'var(--text)' }}
            />

            {/* 属性矩阵（拉宽至 720px 以上自动展开为 4 列） */}
            <div className={`grid ${isWide ? 'grid-cols-4' : 'grid-cols-2'} gap-3 text-[12px]`}>
              <label className="space-y-1">
                <span style={{ color: 'var(--text-muted)' }}>状态</span>
                <select
                  value={detail.state?.id || ''}
                  onChange={(e) => patchIssue({ state: { id: e.target.value } })}
                  className="w-full h-8 px-2 rounded-md text-[12px]"
                  style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
                >
                  {(team?.states || []).map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span style={{ color: 'var(--text-muted)' }}>优先级</span>
                <select
                  value={detail.priority}
                  onChange={(e) => patchIssue({ priority: Number(e.target.value) })}
                  className="w-full h-8 px-2 rounded-md text-[12px]"
                  style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
                >
                  {PRIORITY_OPTIONS.map((p) => (
                    <option key={p.value} value={p.value}>{p.label}</option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span style={{ color: 'var(--text-muted)' }}>负责人</span>
                <select
                  value={detail.assignee?.id || ''}
                  onChange={(e) => patchIssue({ assignee: e.target.value ? { id: e.target.value } : null })}
                  className="w-full h-8 px-2 rounded-md text-[12px]"
                  style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
                >
                  <option value="">未指派</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>{u.name}</option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span style={{ color: 'var(--text-muted)' }}>所属项目</span>
                <select
                  value={detail.project?.id || ''}
                  onChange={(e) => patchIssue({ project: e.target.value ? { id: e.target.value } : null })}
                  className="w-full h-8 px-2 rounded-md text-[12px]"
                  style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
                >
                  <option value="">未关联</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </label>
            </div>

            {/* 标签展示与增量增删 */}
            <div className="flex flex-wrap items-center gap-1.5 text-[12px]" ref={labelMenuRef}>
              <span className="mr-1 shrink-0" style={{ color: 'var(--text-muted)' }}>标签</span>
              {detail.labels.length === 0 ? (
                <span className="text-[11px] mr-1" style={{ color: 'var(--text-muted)' }}>暂无标签</span>
              ) : (
                detail.labels.map((l) => (
                  <span
                    key={l.id}
                    className="h-6 pl-2 pr-1 rounded-md text-[11px] inline-flex items-center gap-1"
                    style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
                  >
                    <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: l.color }} />
                    <span>{l.name}</span>
                    <button
                      type="button"
                      onClick={() => toggleIssueLabel(l.id, true)}
                      title={`移除标签 ${l.name}`}
                      aria-label={`移除标签 ${l.name}`}
                      className="p-0.5 rounded hover:opacity-80 cursor-pointer bg-transparent border-0 inline-flex items-center"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))
              )}

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setLabelMenuOpen((open) => !open)}
                  className="h-6 px-2 rounded-md text-[11px] inline-flex items-center gap-1 cursor-pointer"
                  style={{ background: 'transparent', border: '1px dashed var(--border-strong)', color: 'var(--text-muted)' }}
                >
                  <Plus size={11} />
                  添加标签
                </button>
                {labelMenuOpen && (
                  <div
                    role="menu"
                    aria-label="选择工单标签"
                    className="absolute left-0 top-7 z-30 w-48 max-h-56 overflow-y-auto rounded-lg p-1 shadow-lg"
                    style={{ background: 'var(--surface)', border: '1px solid var(--border-strong)' }}
                  >
                    {(() => {
                      const selectable = filterSelectableIssueLabels(issueLabels, detail.teamId);
                      const attachedIds = new Set(detail.labels.map((lb) => lb.id));
                      if (selectable.length === 0) {
                        return (
                          <div className="px-2.5 py-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            暂无可选标签
                          </div>
                        );
                      }
                      return selectable.map((opt) => {
                        const checked = attachedIds.has(opt.id);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => toggleIssueLabel(opt.id, checked)}
                            className="w-full px-2 py-1.5 rounded-md text-[12px] flex items-center justify-between gap-2 text-left cursor-pointer border-0"
                            style={{
                              background: checked ? 'var(--surface-raised)' : 'transparent',
                              color: 'var(--text)',
                            }}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span className="w-2 h-2 rounded-full shrink-0" style={{ background: opt.color }} />
                              <span className="truncate">{opt.name}</span>
                            </span>
                            {checked && <Check size={12} style={{ color: 'var(--accent)' }} />}
                          </button>
                        );
                      });
                    })()}
                  </div>
                )}
              </div>
            </div>

            {/* 描述（阅读态格式化渲染 Markdown，点击编辑切换） */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>描述</span>
                  {editingDesc && (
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
                  )}
                </div>
                {editingDesc ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setDescDraft(detail.description || '');
                        setEditingDesc(false);
                        setDescTab('edit');
                      }}
                      className="text-[11px] px-2 py-0.5 rounded cursor-pointer"
                      style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await patchIssue({ description: descDraft });
                        if (ok) {
                          setEditingDesc(false);
                          setDescTab('edit');
                        }
                      }}
                      className="text-[11px] px-2 py-0.5 rounded cursor-pointer"
                      style={{ background: 'var(--accent)', border: 'none', color: 'var(--accent-text)' }}
                    >
                      保存描述
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setDescDraft(detail.description || '');
                      setEditingDesc(true);
                      setDescTab('edit');
                    }}
                    className="text-[11px] px-2 py-0.5 rounded flex items-center gap-1 cursor-pointer"
                    style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
                  >
                    <Pencil size={11} />
                    编辑
                  </button>
                )}
              </div>

              {editingDesc ? (
                descTab === 'edit' ? (
                  <textarea
                    autoFocus
                    value={descDraft}
                    onChange={(e) => setDescDraft(e.target.value)}
                    rows={8}
                    placeholder="填写工单详细说明（支持 Markdown）"
                    className="w-full p-2.5 rounded-lg text-[13px] font-mono-id leading-relaxed resize-y"
                    style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
                  />
                ) : (
                  <div
                    className="p-3 rounded-lg min-h-[120px]"
                    style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)' }}
                  >
                    {descDraft.trim() ? (
                      <div className="md-surface-nested">
                        <MarkdownContent content={descDraft} compact />
                      </div>
                    ) : (
                      <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>暂无预览内容</div>
                    )}
                  </div>
                )
              ) : detail.description && detail.description.trim() ? (
                <div
                  className="p-3 rounded-lg md-surface-nested"
                  style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)' }}
                  onDoubleClick={() => {
                    setDescDraft(detail.description || '');
                    setEditingDesc(true);
                    setDescTab('edit');
                  }}
                >
                  <MarkdownContent content={detail.description} compact />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setDescDraft('');
                    setEditingDesc(true);
                    setDescTab('edit');
                  }}
                  className="w-full text-left p-3 rounded-lg text-[12px] cursor-pointer"
                  style={{ background: 'transparent', border: '1px dashed var(--border-strong)', color: 'var(--text-muted)' }}
                >
                  暂无描述，点击添加（支持 Markdown）
                </button>
              )}
            </div>

            {/* 子工单 */}
            <div className="space-y-2 pt-3" style={{ borderTop: '1px solid var(--border)' }}>
              <div className="text-[12px] font-medium">子工单（{detail.children.length}）</div>
              {detail.children.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => onOpenIssue(ch.id)}
                  className="w-full h-8 px-2.5 rounded-md flex items-center gap-2 text-left text-[12px] cursor-pointer"
                  style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
                >
                  <span className="w-2 h-2 rounded-full" style={{ background: ch.state?.color || '#94a3b8' }} />
                  <span className="font-mono-id" style={{ color: 'var(--text-muted)' }}>{ch.identifier}</span>
                  <span className="truncate flex-1">{ch.title}</span>
                </button>
              ))}
              <form onSubmit={handleCreateSubIssue} className="flex gap-2">
                <input
                  value={subTitle}
                  onChange={(e) => setSubTitle(e.target.value)}
                  placeholder="新增子工单标题"
                  className="flex-1 h-8 px-2.5 rounded-md text-[12px]"
                  style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
                />
                <button
                  type="submit"
                  className="h-8 px-3 rounded-md text-[12px] cursor-pointer"
                  style={{ background: 'var(--surface-raised)', border: '1px solid var(--border-strong)', color: 'var(--text)' }}
                >
                  添加
                </button>
              </form>
            </div>

            {/* 附件与提醒 */}
            <div className="space-y-2 pt-3" style={{ borderTop: '1px solid var(--border)' }}>
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium">附件与资源（{detail.attachments.length}）</span>
                <label className="text-[12px] flex items-center gap-1 cursor-pointer" style={{ color: 'var(--accent)' }}>
                  <Paperclip size={13} />
                  {uploading ? '上传中' : '上传文件'}
                  <input
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleFileUpload(f);
                    }}
                  />
                </label>
              </div>
              {detail.attachments.map((a) => (
                <a
                  key={a.id}
                  href={a.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block px-2.5 py-1.5 rounded-md text-[12px] truncate"
                  style={{ background: 'var(--surface-raised)', color: 'var(--accent)', textDecoration: 'none' }}
                >
                  {a.title || a.url}
                </a>
              ))}
              <div className="flex items-center gap-2 pt-1">
                <Clock size={14} style={{ color: 'var(--text-muted)' }} />
                <input
                  type="datetime-local"
                  value={remindAt}
                  onChange={(e) => setRemindAt(e.target.value)}
                  className="flex-1 h-7 px-2 rounded-md text-[12px]"
                  style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
                />
                <button
                  type="button"
                  onClick={handleSetReminder}
                  className="h-7 px-2.5 rounded-md text-[12px] cursor-pointer"
                  style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
                >
                  设提醒
                </button>
              </div>
            </div>

            {/* 评论讨论串（支持父子线程缩进与网页回复） */}
            <div className="space-y-3 pt-3" style={{ borderTop: '1px solid var(--border)' }}>
              <div className="text-[12px] font-medium">评论（{detail.comments.length}）</div>
              {buildCommentThread(detail.comments).map(({ comment: c, depth, replyToName, parentMissing }) => {
                const authorName = c.author?.name || '成员';
                const indentClass = depth === 1 ? 'ml-5 pl-3 border-l-2' : depth >= 2 ? 'ml-9 pl-3 border-l-2' : '';
                return (
                  <div
                    key={c.id}
                    className={indentClass}
                    style={depth > 0 ? { borderColor: 'var(--border-strong)' } : undefined}
                  >
                    <div
                      className="p-3 rounded-lg space-y-1.5"
                      style={{
                        background: 'var(--surface-raised)',
                        border: '1px solid var(--border)',
                        opacity: c.resolved ? 0.65 : 1,
                      }}
                    >
                      {(replyToName || parentMissing) && (
                        <div className="text-[11px] flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                          <Reply size={11} />
                          <span>{parentMissing ? '回复的评论已删除' : `回复 ${replyToName}`}</span>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        <span>{authorName} · {formatShortDate(c.createdAt)}</span>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => startReply(c.id, authorName)}
                            className="flex items-center gap-1 cursor-pointer bg-transparent border-0"
                            style={{ color: replyTo?.id === c.id ? 'var(--accent)' : 'var(--text-muted)' }}
                          >
                            <Reply size={12} />
                            回复
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api(`/api/comments/${c.id}/resolve`, {
                                method: 'POST',
                                body: JSON.stringify({ resolved: !c.resolved }),
                              });
                              await load();
                            }}
                            className="flex items-center gap-1 cursor-pointer bg-transparent border-0"
                            style={{ color: c.resolved ? 'var(--success)' : 'var(--text-muted)' }}
                          >
                            <CheckCircle2 size={12} />
                            {c.resolved ? '已解决' : '标记解决'}
                          </button>
                        </div>
                      </div>
                      <div className="md-surface-nested">
                        <MarkdownContent content={c.body} compact />
                      </div>
                    </div>
                  </div>
                );
              })}
              <form onSubmit={handleComment} className="space-y-2">
                {replyTo && (
                  <div
                    className="flex items-center justify-between px-2.5 py-1.5 rounded-md text-[11px]"
                    style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
                  >
                    <span className="flex items-center gap-1">
                      <Reply size={11} />
                      正在回复 {replyTo.authorName}
                    </span>
                    <button
                      type="button"
                      onClick={() => setReplyTo(null)}
                      className="cursor-pointer bg-transparent border-0"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      取消
                    </button>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <div className="flex gap-0.5 p-0.5 rounded-md" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)' }}>
                    {(['edit', 'preview'] as const).map((tabId) => (
                      <button
                        key={tabId}
                        type="button"
                        onClick={() => setCommentTab(tabId)}
                        className="text-[11px] px-2 py-0.5 rounded cursor-pointer border-0"
                        style={{
                          background: commentTab === tabId ? 'var(--surface)' : 'transparent',
                          color: commentTab === tabId ? 'var(--text)' : 'var(--text-muted)',
                        }}
                      >
                        {tabId === 'edit' ? '编辑' : '预览'}
                      </button>
                    ))}
                  </div>
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>支持 Markdown · Ctrl+Enter 发送</span>
                </div>
                {commentTab === 'edit' ? (
                  <textarea
                    ref={commentInputRef}
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        submitComment();
                      }
                    }}
                    rows={3}
                    placeholder={replyTo ? `回复 ${replyTo.authorName}（支持 Markdown）` : '发表评论（支持 Markdown）'}
                    className="w-full p-2.5 rounded-md text-[12px] resize-y"
                    style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
                  />
                ) : (
                  <div
                    className="p-2.5 rounded-md min-h-[72px] md-surface-nested"
                    style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)' }}
                  >
                    {commentText.trim() ? (
                      <MarkdownContent content={commentText} compact />
                    ) : (
                      <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>暂无预览内容</div>
                    )}
                  </div>
                )}
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="h-8 px-3 rounded-md text-[12px] flex items-center gap-1 cursor-pointer"
                    style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}
                  >
                    <Send size={13} />
                    发送
                  </button>
                </div>
              </form>
            </div>

            {/* 审计动态 */}
            <div className="space-y-2 pt-3" style={{ borderTop: '1px solid var(--border)' }}>
              <div className="text-[12px] font-medium">变更动态（{detail.activity.length}）</div>
              <div className="space-y-1.5">
                {detail.activity.slice(0, 12).map((a) => (
                  <div key={a.id} className="flex items-start justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    <span className="min-w-0 break-words leading-relaxed">
                      <span style={{ color: 'var(--text-secondary)' }}>{a.actor?.name || '系统'}</span>
                      {' · '}
                      {formatIssueActivitySummary(a)}
                      <span className="ml-1.5 px-1 rounded font-mono-id inline-block" style={{ background: 'var(--surface-raised)' }}>{a.channel}</span>
                    </span>
                    <span className="tabular-nums shrink-0">{formatShortDate(a.createdAt)}</span>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
