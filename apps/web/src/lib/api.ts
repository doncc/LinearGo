/**
 * LinearGo 前端 API 请求封装与通用中文枚举映射
 */
export async function api<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };
  if (options.body && typeof options.body === 'string' && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });
  if (!res.ok) {
    let msg = `请求失败（${res.status}）`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) msg = data.error;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

export const STATE_TYPE_LABELS: Record<string, string> = {
  triage: '待分诊',
  backlog: '待规划',
  unstarted: '未开始',
  started: '进行中',
  completed: '已完成',
  canceled: '已取消',
};

export const PRIORITY_OPTIONS = [
  { value: 0, label: '无优先级', short: '—', color: '#7b8394' },
  { value: 1, label: '紧急', short: 'P1', color: '#ef4444' },
  { value: 2, label: '高', short: 'P2', color: '#f97316' },
  { value: 3, label: '中', short: 'P3', color: '#eab308' },
  { value: 4, label: '低', short: 'P4', color: '#64748b' },
];

export function priorityInfo(p: number) {
  return PRIORITY_OPTIONS.find((x) => x.value === p) || PRIORITY_OPTIONS[0];
}

export const PROJECT_STATE_LABELS: Record<string, string> = {
  backlog: '待规划',
  planned: '已计划',
  started: '进行中',
  paused: '已暂停',
  completed: '已完成',
  canceled: '已取消',
};

export const HEALTH_LABELS: Record<string, { label: string; color: string }> = {
  onTrack: { label: '正常推进', color: '#10b981' },
  atRisk: { label: '存在风险', color: '#f59e0b' },
  offTrack: { label: '进度滞后', color: '#ef4444' },
};

export const ROLE_LABELS: Record<string, string> = {
  admin: '管理员',
  member: '成员',
  guest: '访客（只读）',
};

export interface UserItem {
  id: string;
  name: string;
  displayName?: string;
  email: string;
  role: 'admin' | 'member' | 'guest';
  active: boolean;
}

export interface WorkflowStateItem {
  id: string;
  teamId: string;
  name: string;
  type: string;
  color: string;
  position: number;
  isDefault?: boolean;
}

export interface TeamItem {
  id: string;
  name: string;
  key: string;
  description?: string | null;
  color?: string | null;
  private?: boolean;
  cyclesEnabled?: boolean;
  triageEnabled?: boolean;
  nextIssueNumber: number;
  states: WorkflowStateItem[];
}

export interface LabelItem {
  id: string;
  name: string;
  color: string;
  scope?: string;
  teamId?: string | null;
  isGroup?: boolean;
  retiredAt?: string | null;
}

export interface IssueItem {
  id: string;
  identifier: string;
  number: number;
  teamId: string;
  title: string;
  description?: string | null;
  priority: number;
  estimate?: number | null;
  dueDate?: string | null;
  archivedAt?: string | null;
  trashedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  team: { id: string; key: string; name: string; color?: string } | null;
  state: { id: string; name: string; type: string; color: string } | null;
  assignee: UserItem | null;
  creator: UserItem | null;
  project: { id: string; name: string; slug: string; color?: string } | null;
  milestone: { id: string; name: string } | null;
  cycle: { id: string; number: number; name?: string | null } | null;
  labels: LabelItem[];
  attachments: Array<{ id: string; title?: string; url: string }>;
  previousIdentifiers?: string[];
}

export function formatShortDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * 兼容局域网纯 HTTP 环境的剪贴板复制函数
 * 非 HTTPS 且非 localhost 时浏览器会禁用 navigator.clipboard，自动回退到隐藏 textarea + execCommand。
 */
export async function copyText(text: string): Promise<boolean> {
  if (typeof window !== 'undefined' && window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* 继续走兜底方案 */
    }
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.top = '-9999px';
    el.style.left = '-9999px';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.focus();
    el.select();
    el.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}
