/**
 * 初始化向导与登录页面
 * 首次空库自动进入初始化，完成后一次性明文展示默认 MCP 读写密钥。
 */
import { useState } from 'react';
import { Check, Copy, Layers } from 'lucide-react';
import { api, copyText } from '../lib/api';

interface AuthPageProps {
  initialized: boolean;
  workspaceName?: string;
  onAuthenticated: () => void;
}

export function AuthPage({ initialized, workspaceName, onAuthenticated }: AuthPageProps) {
  const [wsName, setWsName] = useState('LinearGo 团队空间');
  const [teamName, setTeamName] = useState('核心研发');
  const [teamKey, setTeamKey] = useState('ENG');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [initToken, setInitToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (!initialized) {
        const res = await api<{ initialApiToken: string }>('/api/bootstrap/init', {
          method: 'POST',
          body: JSON.stringify({
            workspaceName: wsName,
            adminName: name || '管理员',
            adminEmail: email,
            adminPassword: password,
            defaultTeamName: teamName,
            defaultTeamKey: teamKey,
          }),
        });
        setInitToken(res.initialApiToken);
      } else {
        await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        onAuthenticated();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function copyToken() {
    if (!initToken) return;
    const ok = await copyText(initToken);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } else {
      setError('当前浏览器阻止了自动复制，请点选下方密钥后按 Ctrl+C 复制');
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-6" style={{ background: 'var(--bg)' }}>
      <div
        className="w-full max-w-[420px] rounded-xl p-8"
        style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
      >
        <div className="flex items-center gap-3 mb-6">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center"
            style={{ background: 'var(--accent)', color: 'var(--accent-text)' }}
          >
            <Layers size={16} strokeWidth={1.75} />
          </div>
          <div>
            <div className="text-[15px] font-semibold tracking-tight">LinearGo</div>
            <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              {initialized ? workspaceName || '局域网项目协作工作台' : '首次启动初始化'}
            </div>
          </div>
        </div>

        {initToken ? (
          <div className="space-y-4">
            <h1 className="text-[18px] font-medium m-0">工作区初始化完成</h1>
            <p className="text-[13px] m-0" style={{ color: 'var(--text-secondary)' }}>
              已为你签发初始 MCP 读写密钥。该明文仅在此处展示一次，请保存后再进入工作台。
            </p>
            <div
              className="rounded-lg p-3 flex items-center gap-2"
              style={{ background: 'var(--surface-raised)', border: '1px solid var(--border-strong)' }}
            >
              <code className="font-mono-id text-[12px] flex-1 break-all select-all">{initToken}</code>
              <button
                type="button"
                onClick={copyToken}
                className="px-2.5 py-1.5 rounded-md text-[12px] flex items-center gap-1 cursor-pointer"
                style={{ background: 'var(--surface)', border: '1px solid var(--border-strong)', color: 'var(--text)' }}
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? '已复制' : '复制'}
              </button>
            </div>
            <button
              type="button"
              onClick={onAuthenticated}
              className="w-full h-9 rounded-lg text-[13px] font-medium cursor-pointer"
              style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}
            >
              进入 LinearGo 工作台
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <h1 className="text-[18px] font-medium m-0">
              {initialized ? '登录工作区' : '创建工作区与管理员'}
            </h1>

            {!initialized && (
              <>
                <label className="block">
                  <span className="block text-[12px] mb-1.5" style={{ color: 'var(--text-secondary)' }}>工作区名称</span>
                  <input
                    value={wsName}
                    onChange={(e) => setWsName(e.target.value)}
                    required
                    className="w-full h-9 px-3 rounded-lg text-[13px]"
                    style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
                  />
                </label>
                <div className="grid grid-cols-3 gap-3">
                  <label className="col-span-2 block">
                    <span className="block text-[12px] mb-1.5" style={{ color: 'var(--text-secondary)' }}>默认团队名称</span>
                    <input
                      value={teamName}
                      onChange={(e) => setTeamName(e.target.value)}
                      required
                      className="w-full h-9 px-3 rounded-lg text-[13px]"
                      style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
                    />
                  </label>
                  <label className="block">
                    <span className="block text-[12px] mb-1.5" style={{ color: 'var(--text-secondary)' }}>团队短键</span>
                    <input
                      value={teamKey}
                      onChange={(e) => setTeamKey(e.target.value.toUpperCase().slice(0, 7))}
                      required
                      className="w-full h-9 px-3 rounded-lg text-[13px] font-mono-id"
                      style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
                    />
                  </label>
                </div>
                <label className="block">
                  <span className="block text-[12px] mb-1.5" style={{ color: 'var(--text-secondary)' }}>管理员姓名</span>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例如：张工"
                    required
                    className="w-full h-9 px-3 rounded-lg text-[13px]"
                    style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
                  />
                </label>
              </>
            )}

            <label className="block">
              <span className="block text-[12px] mb-1.5" style={{ color: 'var(--text-secondary)' }}>邮箱</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@local.lan"
                required
                className="w-full h-9 px-3 rounded-lg text-[13px]"
                style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
              />
            </label>

            <label className="block">
              <span className="block text-[12px] mb-1.5" style={{ color: 'var(--text-secondary)' }}>密码（至少 6 位）</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                className="w-full h-9 px-3 rounded-lg text-[13px]"
                style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text)' }}
              />
            </label>

            {error && (
              <div
                className="text-[12px] px-3 py-2 rounded-lg"
                style={{ background: 'rgba(220,38,38,0.08)', color: 'var(--danger)', border: '1px solid rgba(220,38,38,0.2)' }}
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full h-9 rounded-lg text-[13px] font-medium cursor-pointer disabled:opacity-60"
              style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}
            >
              {loading ? '处理中' : initialized ? '登录' : '完成初始化并进入'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
