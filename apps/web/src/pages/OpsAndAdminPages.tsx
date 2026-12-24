/**
 * 收件箱与提醒、自动化与代码评审、AI 技能、系统管理（MCP 密钥 / 135 工具矩阵 / 历史迁移 / 成员 / 反馈与备份）
 */
import { useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Play, Plus, Upload } from 'lucide-react';
import { api, copyText, formatShortDate, ROLE_LABELS, type UserItem } from '../lib/api';
import { resolveInboxNotificationBadge, type InboxAssignmentStatus } from '../lib/issueDisplayHelper';
import { MarkdownContent } from '../components/MarkdownContent';

// ============== 1. 收件箱与提醒 ==============
export function InboxPage({ onOpenIssue, refreshKey = 0 }: { onOpenIssue: (id: string) => void; refreshKey?: number }) {
  const [notes, setNotes] = useState<
    Array<{
      id: string;
      entityType: string;
      entityId: string;
      type?: string;
      summary: string;
      isRead: boolean;
      isSnoozed: boolean;
      createdAt: string;
      assignmentStatus?: InboxAssignmentStatus;
      currentAssignee?: { id: string; name: string; displayName: string | null } | null;
      issueIdentifier?: string;
    }>
  >([]);
  const [reminders, setReminders] = useState<Array<{ id: string; entityId: string; comment?: string; remindAt: string; isDue: boolean }>>([]);

  async function load() {
    const res = await api<{
      nodes: typeof notes;
      reminders: typeof reminders;
    }>('/api/inbox');
    setNotes(res.nodes || []);
    setReminders(res.reminders || []);
  }

  useEffect(() => {
    load();
  }, [refreshKey]);

  return (
    <div className="h-full flex flex-col">
      <div className="px-6 py-3 flex items-center gap-3" style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface)' }}>
        <h1 className="text-[15px] font-medium m-0">收件箱与提醒</h1>
        <span className="font-mono-id text-[12px]" style={{ color: 'var(--text-muted)' }}>
          {notes.filter((n) => !n.isRead).length} 未读
        </span>
      </div>
      <div className="flex-1 overflow-auto p-4 sm:p-6 max-w-3xl space-y-6">
        <div className="space-y-2">
          <div className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>通知</div>
          {notes.length === 0 ? (
            <div className="p-8 text-center rounded-xl text-[12px]" style={{ background: 'var(--surface)', border: '1px dashed var(--border-strong)', color: 'var(--text-muted)' }}>
              暂无通知
            </div>
          ) : (
            notes.map((n) => {
              const badge = resolveInboxNotificationBadge(n);
              const isStale = badge?.tone === 'muted' || badge?.tone === 'warning';
              const badgeStyle =
                badge?.tone === 'active'
                  ? { background: 'rgba(16, 185, 129, 0.14)', color: '#10b981' }
                  : badge?.tone === 'warning'
                  ? { background: 'rgba(245, 158, 11, 0.14)', color: 'var(--warning)' }
                  : { background: 'var(--surface-raised)', color: 'var(--text-muted)' };
              return (
                <div
                  key={n.id}
                  className="p-3.5 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3"
                  style={{
                    background: 'var(--surface)',
                    border: '1px solid var(--border)',
                    opacity: n.isRead ? 0.65 : isStale ? 0.85 : 1,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (n.entityType === 'Issue' && n.assignmentStatus !== 'missing' && n.assignmentStatus !== 'unavailable') {
                        onOpenIssue(n.entityId);
                      }
                    }}
                    className="text-left flex-1 min-w-0 bg-transparent border-0 p-0 text-[13px]"
                    style={{
                      color: 'var(--text)',
                      cursor: n.entityType === 'Issue' && n.assignmentStatus !== 'missing' && n.assignmentStatus !== 'unavailable' ? 'pointer' : 'default',
                    }}
                  >
                    <div className="break-words">{n.summary}</div>
                    <div className="flex flex-wrap items-center gap-2 mt-1">
                      <span className="text-[11px] font-mono-id" style={{ color: 'var(--text-muted)' }}>
                        {formatShortDate(n.createdAt)}
                      </span>
                      {badge && (
                        <span
                          className="text-[11px] px-1.5 py-0.5 rounded-md font-medium whitespace-nowrap"
                          style={badgeStyle}
                        >
                          {badge.label}
                        </span>
                      )}
                    </div>
                  </button>
                  <div className="flex gap-3 sm:gap-2 text-[12px] shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={async () => {
                        await api(`/api/inbox/${n.id}`, { method: 'PATCH', body: JSON.stringify({ isRead: !n.isRead }) });
                        await load();
                      }}
                      className="bg-transparent border-0 cursor-pointer"
                      style={{ color: 'var(--accent)' }}
                    >
                      {n.isRead ? '标未读' : '已读'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api(`/api/inbox/${n.id}`, { method: 'PATCH', body: JSON.stringify({ isArchived: true }) });
                        await load();
                      }}
                      className="bg-transparent border-0 cursor-pointer"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      归档
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="space-y-2">
          <div className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>个人提醒（读取时实时计算到期）</div>
          {reminders.length === 0 ? (
            <div className="p-6 text-center rounded-xl text-[12px]" style={{ background: 'var(--surface)', border: '1px dashed var(--border-strong)', color: 'var(--text-muted)' }}>
              暂无提醒，可在任意工单抽屉内设置
            </div>
          ) : (
            reminders.map((r) => (
              <div key={r.id} className="p-3 rounded-xl flex items-center justify-between text-[13px]" style={{ background: 'var(--surface)', border: `1px solid ${r.isDue ? 'var(--warning)' : 'var(--border)'}` }}>
                <span>{r.comment || '工单提醒'} {r.isDue && <span className="text-[11px] ml-1" style={{ color: 'var(--warning)' }}>已到期</span>}</span>
                <span className="font-mono-id text-[12px]" style={{ color: 'var(--text-muted)' }}>{formatShortDate(r.remindAt)}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

// ============== 2. 自动化、代码评审与 AI 技能 ==============
export function OpsPage() {
  const [tab, setTab] = useState<'automations' | 'review' | 'skills'>('automations');
  const [autos, setAutos] = useState<Array<{ id: string; name: string; type: string; enabled: boolean; agentPrompt: string }>>([]);
  const [runs, setRuns] = useState<Array<{ id: string; output: string; status: string; startedAt: string }>>([]);
  const [criteria, setCriteria] = useState<Array<{ id: string; name: string; instructions: string; enabled: boolean }>>([]);
  const [riskEnabled, setRiskEnabled] = useState(false);
  const [riskText, setRiskText] = useState('');
  const [skills, setSkills] = useState<Array<{ id: string; title: string; body: string }>>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tip, setTip] = useState('');

  async function load() {
    const [au, rv, sk] = await Promise.all([
      api<{ nodes: typeof autos; recentRuns: typeof runs }>('/api/automations'),
      api<{ nodes: typeof criteria; risk: { enabled: boolean; instructions: string } }>('/api/review'),
      api<{ nodes: typeof skills }>('/api/skills'),
    ]);
    setAutos(au.nodes || []);
    setRuns(au.recentRuns || []);
    setCriteria(rv.nodes || []);
    setRiskEnabled(Boolean(rv.risk?.enabled));
    setRiskText(rv.risk?.instructions || '');
    setSkills(sk.nodes || []);
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="h-full flex flex-col">
      <div className="px-6 py-3 flex items-center gap-4" style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface)' }}>
        <h1 className="text-[15px] font-medium m-0">自动化、评审与 AI 技能</h1>
        <div className="flex gap-1">
          {[
            { id: 'automations', label: '自动化规则' },
            { id: 'review', label: '代码评审' },
            { id: 'skills', label: 'AI 技能库' },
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
        {tip && <span className="text-[12px]" style={{ color: 'var(--warning)' }}>{tip}</span>}
      </div>

      <div className="flex-1 overflow-auto p-6 max-w-4xl space-y-5">
        {tab === 'automations' && (
          <>
            <div className="px-3 py-2 rounded-lg text-[12px]" style={{ background: 'var(--surface-raised)', color: 'var(--text-secondary)' }}>
              局域网极简模式：自动化规则正常持久化，手动触发时记录模拟运行日志（未接入外部大模型网关）。
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!title.trim()) return;
                await api('/api/automations', { method: 'POST', body: JSON.stringify({ name: title.trim(), agentPrompt: body || '默认提示词' }) });
                setTitle('');
                setBody('');
                await load();
              }}
              className="flex flex-wrap gap-2"
            >
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="规则名称" className="h-8 px-2.5 rounded-md text-[12px] w-48" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }} />
              <input value={body} onChange={(e) => setBody(e.target.value)} placeholder="执行提示词" className="h-8 px-2.5 rounded-md text-[12px] flex-1 min-w-[200px]" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }} />
              <button type="submit" className="h-8 px-3 rounded-md text-[12px] font-medium cursor-pointer" style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}>新建规则</button>
            </form>
            <div className="rounded-xl overflow-hidden" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              {autos.length === 0 ? (
                <div className="p-8 text-center text-[12px]" style={{ color: 'var(--text-muted)' }}>暂无自动化规则</div>
              ) : (
                autos.map((a, i) => (
                  <div key={a.id} className="px-4 py-3 flex items-center justify-between gap-3 text-[13px]" style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border)' }}>
                    <div className="min-w-0">
                      <div className="font-medium">{a.name}</div>
                      <div className="text-[12px] truncate" style={{ color: 'var(--text-muted)' }}>{a.agentPrompt}</div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await api<{ _linearGoNotice?: { reason: string } }>(`/api/automations/${a.id}/run`, { method: 'POST' });
                        setTip(res._linearGoNotice?.reason || '已记录运行');
                        await load();
                      }}
                      className="h-7 px-2.5 rounded-md text-[12px] flex items-center gap-1 cursor-pointer"
                      style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
                    >
                      <Play size={12} />模拟运行
                    </button>
                  </div>
                ))
              )}
            </div>
            {runs.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>最近运行记录</div>
                {runs.slice(0, 5).map((r) => (
                  <div key={r.id} className="px-3 py-2 rounded-lg text-[12px]" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
                    <span className="font-mono-id mr-2" style={{ color: 'var(--text-muted)' }}>{formatShortDate(r.startedAt)}</span>
                    {r.output}
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {tab === 'review' && (
          <div className="space-y-4">
            <div className="px-3 py-2 rounded-lg text-[12px]" style={{ background: 'var(--surface-raised)', color: 'var(--text-secondary)' }}>
              当前未接入外部 GitHub/GitLab，评审标准与风险评估在本地持久化保存。
            </div>
            <div className="p-4 rounded-xl space-y-2.5" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              <label className="flex items-center gap-2 text-[13px] font-medium">
                <input type="checkbox" checked={riskEnabled} onChange={(e) => setRiskEnabled(e.target.checked)} />
                启用风险评估
              </label>
              <textarea value={riskText} onChange={(e) => setRiskText(e.target.value)} rows={2} className="w-full p-2.5 rounded-md text-[12px]" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }} />
              <button
                type="button"
                onClick={async () => {
                  await api('/api/review/risk', { method: 'PUT', body: JSON.stringify({ enabled: riskEnabled, instructions: riskText }) });
                  setTip('已保存风险评估配置');
                }}
                className="h-8 px-3 rounded-md text-[12px] cursor-pointer"
                style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}
              >
                保存配置
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!title.trim()) return;
                await api('/api/review/criteria', { method: 'POST', body: JSON.stringify({ name: title.trim(), instructions: body }) });
                setTitle('');
                setBody('');
                await load();
              }}
              className="flex flex-wrap gap-2"
            >
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="评审标准名称" className="h-8 px-2.5 rounded-md text-[12px] w-48" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }} />
              <input value={body} onChange={(e) => setBody(e.target.value)} placeholder="评审检查指令" className="h-8 px-2.5 rounded-md text-[12px] flex-1" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }} />
              <button type="submit" className="h-8 px-3 rounded-md text-[12px] cursor-pointer" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border-strong)', color: 'var(--text)' }}>添加标准</button>
            </form>
            <div className="rounded-xl overflow-hidden" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              {criteria.length === 0 ? (
                <div className="p-6 text-center text-[12px]" style={{ color: 'var(--text-muted)' }}>暂无自定义评审标准</div>
              ) : (
                criteria.map((c, i) => (
                  <div key={c.id} className="px-4 py-3 flex justify-between items-center text-[13px]" style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border)' }}>
                    <div>
                      <div className="font-medium">{c.name}</div>
                      <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>{c.instructions}</div>
                    </div>
                    <button type="button" onClick={async () => { await api(`/api/review/criteria/${c.id}`, { method: 'DELETE' }); await load(); }} className="text-[12px] bg-transparent border-0 cursor-pointer" style={{ color: 'var(--danger)' }}>删除</button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'skills' && (
          <div className="space-y-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!title.trim()) return;
                await api('/api/skills', { method: 'POST', body: JSON.stringify({ title: title.trim(), body }) });
                setTitle('');
                setBody('');
                await load();
              }}
              className="space-y-2 p-4 rounded-xl"
              style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
            >
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="技能标题" className="w-full h-8 px-2.5 rounded-md text-[13px]" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }} />
              <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} placeholder="可复用指令正文" className="w-full p-2.5 rounded-md text-[12px]" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }} />
              <button type="submit" className="h-8 px-3 rounded-md text-[12px] font-medium cursor-pointer" style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}>保存技能</button>
            </form>
            {skills.map((s) => (
              <div key={s.id} className="p-4 rounded-xl flex justify-between items-start gap-3" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-[14px]">{s.title}</div>
                  <div className="mt-1.5">
                    <MarkdownContent content={s.body} compact />
                  </div>
                </div>
                <button type="button" onClick={async () => { await api(`/api/skills/${s.id}`, { method: 'DELETE' }); await load(); }} className="text-[12px] bg-transparent border-0 cursor-pointer" style={{ color: 'var(--danger)' }}>删除</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ============== 3. 系统管理：MCP 密钥、135 工具矩阵、迁移向导、成员 ==============
export function AdminPage({ currentUser, onDataMutated }: { currentUser: UserItem; onDataMutated: () => void }) {
  const [tab, setTab] = useState<'mcp' | 'tools' | 'migration' | 'users'>('mcp');
  const [tokens, setTokens] = useState<Array<{ id: string; name: string; prefix: string; suffix?: string | null; canCopy?: boolean; scope: string; lastUsedAt?: string | null; revokedAt?: string | null }>>([]);
  const [tokenName, setTokenName] = useState('');
  const [tokenScope, setTokenScope] = useState<'rw' | 'ro'>('rw');
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [rowCopiedId, setRowCopiedId] = useState<string | null>(null);
  const [rowCopyError, setRowCopyError] = useState('');

  const [toolReport, setToolReport] = useState<{
    totalCatalog: number;
    totalHandlers: number;
    readonlyCount: number;
    writeCount: number;
    missing: string[];
    tools: Array<{ name: string; group: string; milestone: string; isReadOnly: boolean; adapter: string | null; ready: boolean }>;
  } | null>(null);
  const [toolFilter, setToolFilter] = useState('');

  const [batches, setBatches] = useState<Array<{ id: string; sourceName: string; status: string; report: Record<string, unknown>; createdAt: string }>>([]);
  const [migText, setMigText] = useState('');
  const [migMsg, setMigMsg] = useState('');

  const [users, setUsers] = useState<UserItem[]>([]);
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [newRole, setNewRole] = useState<'admin' | 'member' | 'guest'>('member');
  const [backupStatus, setBackupStatus] = useState<{ lastBackupAt?: string | null; status?: string }>({});

  const baseOrigin = window.location.origin;

  async function load() {
    const [tk, tr, us] = await Promise.all([
      api<typeof tokens>('/api/tokens'),
      api<NonNullable<typeof toolReport>>('/api/system/tools'),
      api<UserItem[]>('/api/users?includeInactive=true'),
    ]);
    setTokens(tk || []);
    setToolReport(tr);
    setUsers(us || []);
    if (currentUser.role === 'admin') {
      api<typeof batches>('/api/migrations').then(setBatches).catch(() => {});
      api<typeof backupStatus>('/api/system/backup-status').then(setBackupStatus).catch(() => {});
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function createToken(e: React.FormEvent) {
    e.preventDefault();
    const res = await api<{ plaintext: string }>('/api/tokens', {
      method: 'POST',
      body: JSON.stringify({ name: tokenName || 'AI Agent 密钥', scope: tokenScope }),
    });
    setFreshToken(res.plaintext);
    setTokenName('');
    await load();
  }

  return (
    <div className="h-full flex flex-col">
      <div className="px-6 py-3 flex flex-wrap items-center gap-4" style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface)' }}>
        <h1 className="text-[15px] font-medium m-0">系统管理</h1>
        <div className="flex gap-1">
          {[
            { id: 'mcp', label: 'MCP 密钥与接入' },
            { id: 'tools', label: `工具矩阵（${toolReport?.totalCatalog || 135}）` },
            { id: 'migration', label: '数据迁移' },
            { id: 'users', label: '成员与备份' },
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

      <div className="flex-1 overflow-auto p-6 max-w-5xl space-y-5">
        {tab === 'mcp' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl space-y-1.5" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
                <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>读写端点</div>
                <div className="font-mono-id text-[13px] break-all">{baseOrigin}/mcp</div>
              </div>
              <div className="p-4 rounded-xl space-y-1.5" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
                <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>只读端点</div>
                <div className="font-mono-id text-[13px] break-all">{baseOrigin}/mcp/readonly</div>
              </div>
            </div>

            {freshToken && (
              <div className="p-4 rounded-xl space-y-2" style={{ background: 'var(--accent-soft)', border: '1px solid var(--accent)' }}>
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[12px] font-medium" style={{ color: 'var(--accent)' }}>当前密钥原文（后续也可在下方列表点击“复制”，请妥善保管）</div>
                  <button
                    type="button"
                    onClick={() => {
                      setFreshToken(null);
                      setCopyError('');
                    }}
                    className="text-[11px] bg-transparent border-0 cursor-pointer"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    隐藏
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <code className="font-mono-id text-[12px] flex-1 break-all select-all">{freshToken}</code>
                  <button
                    type="button"
                    onClick={async () => {
                      setCopyError('');
                      const ok = await copyText(freshToken);
                      if (ok) {
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                      } else {
                        setCopyError('浏览器限制了自动复制，请点选左侧密钥后按 Ctrl+C 复制');
                      }
                    }}
                    className="h-7 px-2.5 rounded-md text-[12px] flex items-center gap-1 cursor-pointer"
                    style={{ background: 'var(--surface)', border: '1px solid var(--border-strong)', color: 'var(--text)' }}
                  >
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                    {copied ? '已复制' : '复制'}
                  </button>
                </div>
                {copyError && <div className="text-[12px]" style={{ color: 'var(--danger)' }}>{copyError}</div>}
              </div>
            )}

            {rowCopyError && (
              <div className="text-[12px] px-3 py-2 rounded-lg" style={{ background: 'rgba(220,38,38,0.08)', color: 'var(--danger)' }}>
                {rowCopyError}
              </div>
            )}

            <form onSubmit={createToken} className="flex flex-wrap gap-2">
              <input value={tokenName} onChange={(e) => setTokenName(e.target.value)} placeholder="密钥备注名（例如：Claude Code）" className="h-8 px-2.5 rounded-md text-[12px] w-64" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }} />
              <select value={tokenScope} onChange={(e) => setTokenScope(e.target.value as 'rw' | 'ro')} className="h-8 px-2 rounded-md text-[12px]" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }}>
                <option value="rw">读写权限</option>
                <option value="ro">仅只读权限</option>
              </select>
              <button type="submit" className="h-8 px-3 rounded-md text-[12px] font-medium flex items-center gap-1 cursor-pointer" style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}>
                <KeyRound size={13} />签发密钥
              </button>
            </form>

            <div className="rounded-xl overflow-hidden" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              {tokens.map((t, i) => (
                <div key={t.id} className="h-10 px-4 flex items-center justify-between text-[12px]" style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border)', opacity: t.revokedAt ? 0.5 : 1 }}>
                  <div className="flex items-center gap-3">
                    <span className="font-medium text-[13px]">{t.name}</span>
                    <span className="font-mono-id" style={{ color: 'var(--text-muted)' }}>
                      {t.suffix ? `${t.prefix}...${t.suffix}` : `${t.prefix}...`}
                    </span>
                    <span className="px-1.5 py-0.5 rounded" style={{ background: 'var(--surface-raised)', color: 'var(--text-secondary)' }}>
                      {t.scope === 'ro' ? '只读' : '读写'}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span style={{ color: 'var(--text-muted)' }}>
                      {t.revokedAt ? '已吊销' : t.lastUsedAt ? `最近使用 ${formatShortDate(t.lastUsedAt)}` : '尚未使用'}
                    </span>
                    {!t.revokedAt && t.canCopy && (
                      <button
                        type="button"
                        onClick={async () => {
                          setRowCopyError('');
                          try {
                            const res = await api<{ plaintext: string }>(`/api/tokens/${t.id}/reveal`, { method: 'POST' });
                            const ok = await copyText(res.plaintext);
                            if (ok) {
                              setRowCopiedId(t.id);
                              setTimeout(() => setRowCopiedId((prev) => (prev === t.id ? null : prev)), 1500);
                            } else {
                              setFreshToken(res.plaintext);
                              setCopyError('浏览器限制了自动复制，请点选上方密钥后按 Ctrl+C 复制');
                            }
                          } catch (err) {
                            setRowCopyError((err as Error).message || '复制密钥失败');
                          }
                        }}
                        className="flex items-center gap-1 bg-transparent border-0 cursor-pointer"
                        style={{ color: rowCopiedId === t.id ? 'var(--success)' : 'var(--accent)' }}
                      >
                        {rowCopiedId === t.id ? <Check size={12} /> : <Copy size={12} />}
                        {rowCopiedId === t.id ? '已复制' : '复制'}
                      </button>
                    )}
                    {!t.revokedAt && (
                      <button type="button" onClick={async () => { await api(`/api/tokens/${t.id}`, { method: 'DELETE' }); await load(); }} className="bg-transparent border-0 cursor-pointer" style={{ color: 'var(--danger)' }}>
                        吊销
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'tools' && toolReport && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: '官方基准总数', value: toolReport.totalCatalog },
                { label: '已绑定实现', value: toolReport.totalHandlers },
                { label: '只读工具', value: toolReport.readonlyCount },
                { label: '缺失数', value: toolReport.missing.length },
              ].map((s) => (
                <div key={s.label} className="p-4 rounded-xl" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
                  <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>{s.label}</div>
                  <div className="text-[22px] font-medium tabular-nums mt-1">{s.value}</div>
                </div>
              ))}
            </div>
            <input value={toolFilter} onChange={(e) => setToolFilter(e.target.value)} placeholder="按工具名或分组筛选" className="h-8 px-3 rounded-md text-[12px] w-64" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }} />
            <div className="rounded-xl overflow-hidden" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              <table className="w-full text-[12px] border-collapse">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                    <th className="text-left px-4 py-2 font-medium">工具名</th>
                    <th className="text-left px-4 py-2 font-medium">分组</th>
                    <th className="text-left px-4 py-2 font-medium">属性</th>
                    <th className="text-left px-4 py-2 font-medium">适配器</th>
                    <th className="text-right px-4 py-2 font-medium">状态</th>
                  </tr>
                </thead>
                <tbody>
                  {toolReport.tools
                    .filter((t) => !toolFilter || t.name.toLowerCase().includes(toolFilter.toLowerCase()) || t.group.toLowerCase().includes(toolFilter.toLowerCase()))
                    .map((t) => (
                      <tr key={t.name} style={{ borderTop: '1px solid var(--border)' }}>
                        <td className="px-4 py-2 font-mono-id">{t.name}</td>
                        <td className="px-4 py-2" style={{ color: 'var(--text-secondary)' }}>{t.group}</td>
                        <td className="px-4 py-2">{t.isReadOnly ? '只读' : '读写'}</td>
                        <td className="px-4 py-2" style={{ color: 'var(--text-muted)' }}>{t.adapter || '本地核心'}</td>
                        <td className="px-4 py-2 text-right" style={{ color: t.ready ? 'var(--success)' : 'var(--danger)' }}>
                          {t.ready ? '已就绪' : '缺失'}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'migration' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl space-y-3" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              <div className="flex items-center justify-between">
                <div className="text-[13px] font-medium">上传或粘贴 Linear JSON 迁移包</div>
                <label className="text-[12px] flex items-center gap-1 cursor-pointer" style={{ color: 'var(--accent)' }}>
                  <Upload size={13} />选择 JSON 文件
                  <input
                    type="file"
                    accept=".json"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      f.text().then(setMigText);
                    }}
                  />
                </label>
              </div>
              <textarea
                value={migText}
                onChange={(e) => setMigText(e.target.value)}
                rows={7}
                placeholder='{"teams":[...],"issues":[...],"projects":[...],"labels":[...],"documents":[...]}'
                className="w-full p-3 rounded-lg font-mono-id text-[12px]"
                style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    setMigMsg('');
                    try {
                      const parsed = JSON.parse(migText || '{}');
                      const batch = await api<{ id: string }>('/api/migrations/preview', {
                        method: 'POST',
                        body: JSON.stringify({ sourceName: 'manual-upload.json', bundle: parsed, conflictPolicy: 'newer' }),
                      });
                      await api(`/api/migrations/${batch.id}/run`, { method: 'POST' });
                      setMigMsg('导入完成，已校准团队工单序号');
                      await load();
                      onDataMutated();
                    } catch (err) {
                      setMigMsg((err as Error).message);
                    }
                  }}
                  className="h-8 px-4 rounded-md text-[12px] font-medium cursor-pointer"
                  style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}
                >
                  预检并执行导入
                </button>
                {migMsg && <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>{migMsg}</span>}
              </div>
            </div>

            <div className="rounded-xl overflow-hidden" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              {batches.length === 0 ? (
                <div className="p-6 text-center text-[12px]" style={{ color: 'var(--text-muted)' }}>暂无迁移记录</div>
              ) : (
                batches.map((b, i) => (
                  <div key={b.id} className="px-4 py-3 text-[12px] flex items-center justify-between" style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border)' }}>
                    <div>
                      <span className="font-medium mr-2">{b.sourceName}</span>
                      <span className="px-1.5 py-0.5 rounded" style={{ background: 'var(--surface-raised)' }}>{b.status}</span>
                    </div>
                    <span className="font-mono-id" style={{ color: 'var(--text-muted)' }}>{formatShortDate(b.createdAt)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'users' && (
          <div className="space-y-5">
            {currentUser.role === 'admin' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await api('/api/users', {
                    method: 'POST',
                    body: JSON.stringify({ email: newEmail, name: newName, password: newPwd, role: newRole }),
                  });
                  setNewEmail('');
                  setNewName('');
                  setNewPwd('');
                  await load();
                }}
                className="flex flex-wrap gap-2 p-4 rounded-xl"
                style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
              >
                <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="姓名" required className="h-8 px-2.5 rounded-md text-[12px] w-32" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                <input value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="邮箱" type="email" required className="h-8 px-2.5 rounded-md text-[12px] w-48" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                <input value={newPwd} onChange={(e) => setNewPwd(e.target.value)} placeholder="初始密码(>=6位)" type="password" required minLength={6} className="h-8 px-2.5 rounded-md text-[12px] w-40" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                <select value={newRole} onChange={(e) => setNewRole(e.target.value as typeof newRole)} className="h-8 px-2 rounded-md text-[12px]" style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}>
                  <option value="member">成员</option>
                  <option value="guest">访客（只读）</option>
                  <option value="admin">管理员</option>
                </select>
                <button type="submit" className="h-8 px-3 rounded-md text-[12px] font-medium flex items-center gap-1 cursor-pointer" style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}>
                  <Plus size={13} />添加成员
                </button>
              </form>
            )}
            <div className="rounded-xl overflow-hidden" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              {users.map((u, i) => (
                <div key={u.id} className="h-10 px-4 flex items-center justify-between text-[13px]" style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border)' }}>
                  <div className="flex items-center gap-3">
                    <span className="font-medium">{u.name}</span>
                    <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>{u.email}</span>
                  </div>
                  <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>{ROLE_LABELS[u.role] || u.role}</span>
                </div>
              ))}
            </div>
            <div className="p-4 rounded-xl text-[12px] flex items-center justify-between" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              <span>最近宿主机备份：{backupStatus.lastBackupAt ? formatShortDate(backupStatus.lastBackupAt) : '尚未执行备份脚本（deploy/backup.sh）'}</span>
              <span style={{ color: 'var(--text-muted)' }}>{backupStatus.status || 'none'}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
