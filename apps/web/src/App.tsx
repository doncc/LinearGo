/**
 * LinearGo 主应用外壳
 * 经典左导航 + 中主区 + 右详情抽屉布局；支持亮暗主题切换、快捷键（C / Ctrl+K / Esc）与 SSE 实时局部刷新。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  CalendarClock,
  CircleDot,
  FileText,
  Layers,
  LogOut,
  Menu,
  Moon,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  Tags,
  Target,
  User,
  Users,
  X,
} from 'lucide-react';
import { api, type LabelItem, type TeamItem, type UserItem } from './lib/api';
import { shouldReloadMetaForEvent } from './lib/projectDisplayHelper';
import { AuthPage } from './pages/AuthPage';
import { IssuesView } from './pages/IssuesView';
import { CatalogPage, CyclesPage, DocumentsPage, ProjectsPage } from './pages/PlanningPages';
import { AdminPage, InboxPage, OpsPage } from './pages/OpsAndAdminPages';
import { IssueDrawer } from './components/IssueDrawer';
import { CommandPalette, CreateIssueModal } from './components/Modals';
import webPkg from '../package.json';

export function App() {
  const [booting, setBooting] = useState(true);
  const [initialized, setInitialized] = useState(false);
  const [wsName, setWsName] = useState('LinearGo');
  const [me, setMe] = useState<UserItem | null>(null);

  const [dark, setDark] = useState(() => localStorage.getItem('lg_theme') !== 'light');
  const [route, setRoute] = useState('/issues');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [teams, setTeams] = useState<TeamItem[]>([]);
  const [users, setUsers] = useState<UserItem[]>([]);
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [issueLabels, setIssueLabels] = useState<LabelItem[]>([]);
  const [activeIssueId, setActiveIssueId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [latestVersion, setLatestVersion] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('lg_theme', dark ? 'dark' : 'light');
  }, [dark]);

  async function bootstrap() {
    setBooting(true);
    try {
      const status = await api<{ initialized: boolean; authenticated?: boolean; workspace: { name: string } | null }>('/api/bootstrap/status');
      setInitialized(status.initialized);
      if (status.workspace?.name) setWsName(status.workspace.name);
      if (status.initialized && status.authenticated) {
        try {
          const user = await api<UserItem>('/api/me');
          setMe(user);
        } catch {
          setMe(null);
        }
      } else {
        setMe(null);
      }
    } finally {
      setBooting(false);
    }
  }

  const loadMeta = useCallback(async () => {
    if (!me) return;
    const [t, u, p, lb] = await Promise.all([
      api<TeamItem[]>('/api/teams'),
      api<UserItem[]>('/api/users'),
      api<{ nodes: Array<{ id: string; name: string }> }>('/api/projects'),
      api<{ nodes: LabelItem[] }>('/api/labels/issue'),
    ]);
    setTeams(t || []);
    setUsers(u || []);
    setProjects(p.nodes || []);
    setIssueLabels(lb.nodes || []);
  }, [me]);

  const loadMetaRef = useRef(loadMeta);
  loadMetaRef.current = loadMeta;

  useEffect(() => {
    bootstrap();
  }, []);

  useEffect(() => {
    if (me) loadMeta();
  }, [me, loadMeta]);

  // 登录后静默检查 GitHub Release 是否有新版（只做文字提示，不引导下载）
  useEffect(() => {
    if (!me) {
      setLatestVersion(null);
      return;
    }
    let cancelled = false;
    api<{ hasUpdate?: boolean; latestVersion?: string | null }>('/api/version/check')
      .then((res) => {
        if (!cancelled && res.hasUpdate && res.latestVersion) {
          setLatestVersion(res.latestVersion);
        }
      })
      .catch(() => {
        // 离线或私有仓库时静默忽略
      });
    return () => {
      cancelled = true;
    };
  }, [me]);

  // 轻量 SSE：收到实体变更通知时刷新列表，涉及团队/项目/里程碑/标签/成员时防抖同步元数据缓存
  useEffect(() => {
    if (!me) return;
    const es = new EventSource('/api/events');
    let metaTimer: ReturnType<typeof setTimeout> | null = null;
    es.addEventListener('change', (ev) => {
      setRefreshKey((k) => k + 1);
      let payload: unknown = null;
      try {
        payload = ev instanceof MessageEvent && ev.data ? JSON.parse(String(ev.data)) : null;
      } catch {
        payload = null;
      }
      if (shouldReloadMetaForEvent(payload)) {
        if (metaTimer) clearTimeout(metaTimer);
        metaTimer = setTimeout(() => {
          loadMetaRef.current();
        }, 150);
      }
    });
    return () => {
      if (metaTimer) clearTimeout(metaTimer);
      es.close();
    };
  }, [me]);

  // 全局快捷键：Ctrl/Cmd+K 搜索、C 新建工单、Esc 关闭弹窗抽屉
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target?.isContentEditable);
      const hasModifier = e.metaKey || e.ctrlKey || e.altKey || e.shiftKey;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setCreateOpen(false);
        setActiveIssueId(null);
      } else if (!inInput && !hasModifier && !e.isComposing && e.key.toLowerCase() === 'c' && me) {
        e.preventDefault();
        setCreateOpen(true);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [me]);

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center text-[13px]" style={{ color: 'var(--text-muted)' }}>
        加载 LinearGo 中
      </div>
    );
  }

  if (!initialized || !me) {
    return (
      <AuthPage
        initialized={initialized}
        workspaceName={wsName}
        onAuthenticated={async () => {
          await bootstrap();
        }}
      />
    );
  }

  const navItem = (label: string, target: string, Icon: typeof CircleDot) => {
    const active = route === target;
    return (
      <button
        key={target}
        type="button"
        onClick={() => {
          setRoute(target);
          setSidebarOpen(false);
        }}
        className="w-full h-8 px-2.5 rounded-md flex items-center gap-2.5 text-[13px] cursor-pointer border-0 text-left"
        style={{
          background: active ? 'var(--surface-raised)' : 'transparent',
          color: active ? 'var(--text)' : 'var(--text-secondary)',
          fontWeight: active ? 500 : 400,
        }}
      >
        <Icon size={15} strokeWidth={1.6} style={{ color: active ? 'var(--accent)' : 'var(--text-muted)', flexShrink: 0 }} />
        <span className="truncate">{label}</span>
      </button>
    );
  };

  const activeTeamMatch = route.match(/^\/team\/([^/]+)(?:\/(.+))?$/);
  const currentTeamId = activeTeamMatch?.[1];
  const currentTeamSub = activeTeamMatch?.[2];
  const currentTeam = teams.find((t) => t.id === currentTeamId);

  const activeProjectMatch = route.match(/^\/project\/([^/]+)\/issues$/);
  const currentProjectId = activeProjectMatch?.[1];
  const currentProject = projects.find((p) => p.id === currentProjectId);

  return (
    <div className="h-screen flex overflow-hidden" style={{ background: 'var(--bg)' }}>
      {/* 移动端菜单按钮 */}
      <button
        type="button"
        onClick={() => setSidebarOpen((v) => !v)}
        className="md:hidden fixed bottom-4 left-4 z-50 w-10 h-10 rounded-full flex items-center justify-center cursor-pointer"
        style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}
        title="菜单"
      >
        {sidebarOpen ? <X size={18} /> : <Menu size={18} />}
      </button>

      {/* 左侧导航栏 */}
      <aside
        className={`${sidebarOpen ? 'fixed inset-y-0 left-0 z-40 flex' : 'hidden md:flex'} w-[248px] shrink-0 flex-col p-3 gap-4 overflow-y-auto`}
        style={{ background: 'var(--surface)', borderRight: '1px solid var(--border)' }}
      >
        {/* 品牌头 */}
        <div className="flex items-center justify-between px-1.5 h-8">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-6 h-6 rounded-md flex items-center justify-center shrink-0" style={{ background: 'var(--accent)', color: '#fff' }}>
              <Layers size={14} strokeWidth={1.75} />
            </div>
            <span className="text-[13px] font-semibold truncate">{wsName}</span>
          </div>
          <button
            type="button"
            onClick={() => setDark((d) => !d)}
            title="切换亮/暗主题"
            className="w-7 h-7 rounded-md flex items-center justify-center cursor-pointer bg-transparent border-0"
            style={{ color: 'var(--text-muted)' }}
          >
            {dark ? <Sun size={14} /> : <Moon size={14} />}
          </button>
        </div>

        {/* 快捷动作 */}
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="w-full h-8 px-2.5 rounded-md flex items-center justify-between text-[12px] cursor-pointer"
            style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}
          >
            <span className="flex items-center gap-2"><Search size={13} />搜索</span>
            <span className="keycap">⌘K</span>
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="w-full h-8 px-2.5 rounded-md flex items-center justify-between text-[12px] font-medium cursor-pointer"
            style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none' }}
          >
            <span className="flex items-center gap-1.5"><Plus size={14} />新建工单</span>
            <span className="font-mono-id text-[11px] opacity-80">C</span>
          </button>
        </div>

        {/* 工作区主导航 */}
        <nav className="space-y-0.5">
          {navItem('收件箱', '/inbox', Bell)}
          {navItem('我的工单', '/my', User)}
          {navItem('全部工单', '/issues', CircleDot)}
          {navItem('项目与里程碑', '/projects', Target)}
          {navItem('迭代周期', '/cycles', CalendarClock)}
          {navItem('文档库', '/documents', FileText)}
        </nav>

        {/* 团队列表 */}
        <div className="space-y-1">
          <div className="px-2.5 text-[11px] flex items-center justify-between" style={{ color: 'var(--text-muted)' }}>
            <span>团队</span>
            <button
              type="button"
              onClick={async () => {
                const name = window.prompt('新团队名称');
                if (!name?.trim()) return;
                const key = window.prompt('团队短键（最长 7 位英文）', name.replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase() || 'TM');
                await api('/api/teams', { method: 'POST', body: JSON.stringify({ name: name.trim(), key }) });
                await loadMeta();
              }}
              className="bg-transparent border-0 cursor-pointer text-[13px]"
              style={{ color: 'var(--text-muted)' }}
              title="新建团队"
            >
              +
            </button>
          </div>
          {teams.map((t) => (
            <div key={t.id} className="space-y-0.5">
              {navItem(`${t.key} · ${t.name}`, `/team/${t.id}`, Users)}
              {currentTeamId === t.id && (
                <div className="pl-6 space-y-0.5">
                  {navItem('待分诊', `/team/${t.id}/triage`, Bell)}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* 配置与运维 */}
        <div className="space-y-0.5 pt-2" style={{ borderTop: '1px solid var(--border)' }}>
          {navItem('标签、模板与视图', '/catalog', Tags)}
          {navItem('自动化与评审', '/ops', SlidersHorizontal)}
          {navItem('系统管理与 MCP', '/admin', Settings)}
        </div>

        {/* 底部当前用户 */}
        <div className="mt-auto pt-3 flex items-center justify-between px-1.5" style={{ borderTop: '1px solid var(--border)' }}>
          <div className="min-w-0">
            <div className="text-[12px] font-medium truncate">{me.name}</div>
            <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>{me.email}</div>
            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
              <span className="text-[10px] font-mono-id opacity-75" style={{ color: 'var(--text-muted)' }}>
                v{webPkg.version}
              </span>
              {latestVersion && (
                <span
                  className="text-[10px] leading-none px-1.5 py-0.5 rounded whitespace-nowrap"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  新版 v{latestVersion}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            title="退出登录"
            onClick={async () => {
              await api('/api/auth/logout', { method: 'POST' });
              setMe(null);
            }}
            className="w-7 h-7 rounded-md flex items-center justify-center cursor-pointer bg-transparent border-0"
            style={{ color: 'var(--text-muted)' }}
          >
            <LogOut size={14} />
          </button>
        </div>
      </aside>

      {/* 中间主内容区 */}
      <main className="flex-1 min-w-0 overflow-hidden">
        {route === '/issues' && (
          <IssuesView
            title="全部工单"
            teams={teams}
            users={users}
            projects={projects}
            refreshKey={refreshKey}
            onSelectIssue={setActiveIssueId}
            onOpenCreate={() => setCreateOpen(true)}
          />
        )}
        {route === '/my' && (
          <IssuesView
            title="我的工单"
            assigneeId={me.id}
            teams={teams}
            users={users}
            projects={projects}
            refreshKey={refreshKey}
            onSelectIssue={setActiveIssueId}
            onOpenCreate={() => setCreateOpen(true)}
          />
        )}
        {currentTeamId && (
          <IssuesView
            title={currentTeamSub === 'triage' ? `${currentTeam?.name || '团队'} · 待分诊` : `${currentTeam?.name || '团队'} · 工单`}
            teamId={currentTeamId}
            triageOnly={currentTeamSub === 'triage'}
            teams={teams}
            users={users}
            projects={projects}
            refreshKey={refreshKey}
            onSelectIssue={setActiveIssueId}
            onOpenCreate={() => setCreateOpen(true)}
          />
        )}
        {currentProjectId && (
          <IssuesView
            title={`${currentProject?.name || '项目'} · 工单`}
            projectId={currentProjectId}
            teams={teams}
            users={users}
            projects={projects}
            refreshKey={refreshKey}
            onSelectIssue={setActiveIssueId}
            onOpenCreate={() => setCreateOpen(true)}
          />
        )}
        {route === '/projects' && (
          <ProjectsPage
            teams={teams}
            refreshKey={refreshKey}
            onChanged={() => {
              loadMeta();
              setRefreshKey((k) => k + 1);
            }}
            onSelectIssue={setActiveIssueId}
            onViewProjectIssues={(pid) => setRoute(`/project/${pid}/issues`)}
          />
        )}
        {route === '/cycles' && <CyclesPage teams={teams} />}
        {route === '/documents' && <DocumentsPage />}
        {route === '/catalog' && <CatalogPage onChanged={loadMeta} />}
        {route === '/inbox' && <InboxPage onOpenIssue={setActiveIssueId} refreshKey={refreshKey} />}
        {route === '/ops' && <OpsPage />}
        {route === '/admin' && <AdminPage currentUser={me} onDataMutated={() => { loadMeta(); setRefreshKey((k) => k + 1); }} />}
      </main>

      {/* 右侧详情抽屉 */}
      <IssueDrawer
        issueId={activeIssueId}
        teams={teams}
        users={users}
        projects={projects}
        issueLabels={issueLabels}
        onClose={() => setActiveIssueId(null)}
        onChanged={() => setRefreshKey((k) => k + 1)}
        onOpenIssue={setActiveIssueId}
      />

      {/* 弹窗 */}
      <CreateIssueModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        teams={teams}
        users={users}
        projects={projects}
        issueLabels={issueLabels}
        defaultTeamId={currentTeamId}
        defaultProjectId={currentProjectId}
        onCreated={() => setRefreshKey((k) => k + 1)}
      />
      <CommandPalette
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onNavigate={setRoute}
        onOpenIssue={setActiveIssueId}
      />
    </div>
  );
}
