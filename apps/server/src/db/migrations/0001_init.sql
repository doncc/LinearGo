-- LinearGo 初始化数据库结构（44 张核心表，幂等执行）
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 域 A：工作区、身份与认证（4 张）
CREATE TABLE IF NOT EXISTS workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  timezone text NOT NULL DEFAULT 'Asia/Shanghai',
  icon text DEFAULT 'layers',
  color text DEFAULT '#6366f1',
  initialized boolean NOT NULL DEFAULT false,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  display_name text,
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'member',
  avatar_url text,
  active boolean NOT NULL DEFAULT true,
  is_bot boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  user_agent text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  token_prefix text NOT NULL,
  token_suffix text,
  token_ciphertext text,
  token_hash text NOT NULL UNIQUE,
  scope text NOT NULL DEFAULT 'rw',
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 存量库幂等补列：保留密钥末尾 5 位用于核对
ALTER TABLE api_tokens ADD COLUMN IF NOT EXISTS token_suffix text;
-- 存量库幂等补列：加密保存个人密钥副本（AES-256-GCM），支持本人再次复制
ALTER TABLE api_tokens ADD COLUMN IF NOT EXISTS token_ciphertext text;

-- 域 B：团队、状态流与分诊（5 张）
CREATE TABLE IF NOT EXISTS teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  parent_team_id uuid,
  name text NOT NULL,
  key text NOT NULL,
  description text,
  icon text DEFAULT 'users',
  color text DEFAULT '#6366f1',
  timezone text NOT NULL DEFAULT 'Asia/Shanghai',
  is_private boolean NOT NULL DEFAULT false,
  cycles_enabled boolean NOT NULL DEFAULT true,
  triage_enabled boolean NOT NULL DEFAULT true,
  next_issue_number integer NOT NULL DEFAULT 1,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS teams_workspace_key_uq ON teams (workspace_id, key);

CREATE TABLE IF NOT EXISTS team_members (
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, user_id)
);

CREATE TABLE IF NOT EXISTS workflow_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name text NOT NULL,
  type text NOT NULL,
  color text NOT NULL DEFAULT '#94a3b8',
  description text,
  position double precision NOT NULL DEFAULT 0,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workflow_states_team_idx ON workflow_states (team_id);

CREATE TABLE IF NOT EXISTS triage_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '默认分诊值班',
  rotation_days integer NOT NULL DEFAULT 7,
  starts_at timestamptz NOT NULL DEFAULT now(),
  member_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cycles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  number integer NOT NULL,
  name text,
  description text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  links jsonb NOT NULL DEFAULT '[]'::jsonb,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS cycles_team_number_uq ON cycles (team_id, number);

-- 域 C：工单与协作核心（7 张）
CREATE TABLE IF NOT EXISTS issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  number integer NOT NULL,
  identifier text NOT NULL UNIQUE,
  title text NOT NULL,
  description text,
  state_id uuid REFERENCES workflow_states(id) ON DELETE SET NULL,
  priority integer NOT NULL DEFAULT 0,
  estimate double precision,
  assignee_id uuid REFERENCES users(id) ON DELETE SET NULL,
  creator_id uuid REFERENCES users(id) ON DELETE SET NULL,
  delegate_id uuid REFERENCES users(id) ON DELETE SET NULL,
  parent_id uuid,
  project_id uuid,
  milestone_id uuid,
  cycle_id uuid REFERENCES cycles(id) ON DELETE SET NULL,
  due_date text,
  snoozed_until_at timestamptz,
  sla_breach_date timestamptz,
  sla_type text,
  sort_order double precision NOT NULL DEFAULT 0,
  links jsonb NOT NULL DEFAULT '[]'::jsonb,
  form_field_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  deferred_meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced boolean NOT NULL DEFAULT true,
  archived_at timestamptz,
  trashed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS issues_team_idx ON issues (team_id);
CREATE INDEX IF NOT EXISTS issues_project_idx ON issues (project_id);
CREATE INDEX IF NOT EXISTS issues_state_idx ON issues (state_id);
CREATE INDEX IF NOT EXISTS issues_assignee_idx ON issues (assignee_id);
CREATE INDEX IF NOT EXISTS issues_parent_idx ON issues (parent_id);
CREATE INDEX IF NOT EXISTS issues_lifecycle_idx ON issues (archived_at, trashed_at);

CREATE TABLE IF NOT EXISTS issue_identifier_aliases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_id uuid NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  old_identifier text NOT NULL UNIQUE,
  reason text NOT NULL DEFAULT 'team_transfer',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS issue_relations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_issue_id uuid NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  target_issue_id uuid NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  type text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS issue_relations_uq ON issue_relations (source_issue_id, target_issue_id, type);

CREATE TABLE IF NOT EXISTS issue_subscribers (
  issue_id uuid NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'subscriber',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (issue_id, user_id, kind)
);

CREATE TABLE IF NOT EXISTS comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  parent_id uuid,
  author_id uuid REFERENCES users(id) ON DELETE SET NULL,
  body text NOT NULL,
  resolved boolean NOT NULL DEFAULT false,
  resolved_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comments_entity_idx ON comments (entity_type, entity_id);

CREATE TABLE IF NOT EXISTS activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  channel text NOT NULL DEFAULT 'web',
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS activity_logs_entity_idx ON activity_logs (entity_type, entity_id, created_at);

CREATE TABLE IF NOT EXISTS issue_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  team_id uuid REFERENCES teams(id) ON DELETE SET NULL,
  creator_id uuid REFERENCES users(id) ON DELETE SET NULL,
  title text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 域 D：项目、里程碑与进度更新（7 张）
CREATE TABLE IF NOT EXISTS projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  slug text NOT NULL,
  description text,
  content text,
  state text NOT NULL DEFAULT 'planned',
  health text NOT NULL DEFAULT 'onTrack',
  priority integer NOT NULL DEFAULT 0,
  icon text DEFAULT 'target',
  color text DEFAULT '#3b82f6',
  lead_id uuid REFERENCES users(id) ON DELETE SET NULL,
  lead_team_id uuid REFERENCES teams(id) ON DELETE SET NULL,
  start_date text,
  target_date text,
  links jsonb NOT NULL DEFAULT '[]'::jsonb,
  slack_channel jsonb,
  deferred_meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  archived_at timestamptz,
  trashed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS projects_workspace_slug_uq ON projects (workspace_id, slug);

CREATE TABLE IF NOT EXISTS project_teams (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, team_id)
);

CREATE TABLE IF NOT EXISTS project_members (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member',
  PRIMARY KEY (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS project_milestones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  target_date text,
  sort_order double precision NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_milestones_project_idx ON project_milestones (project_id);

CREATE TABLE IF NOT EXISTS project_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  author_id uuid REFERENCES users(id) ON DELETE SET NULL,
  body text NOT NULL,
  health text NOT NULL DEFAULT 'onTrack',
  is_diff_hidden boolean NOT NULL DEFAULT false,
  is_draft boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_updates_project_idx ON project_updates (project_id, is_draft);

CREATE TABLE IF NOT EXISTS project_relations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  target_project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  type text NOT NULL DEFAULT 'related',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS project_relations_uq ON project_relations (source_project_id, target_project_id, type);

CREATE TABLE IF NOT EXISTS project_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  creator_id uuid REFERENCES users(id) ON DELETE SET NULL,
  name text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 域 E：统一标签体系（2 张）
CREATE TABLE IF NOT EXISTS labels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  scope text NOT NULL,
  team_id uuid REFERENCES teams(id) ON DELETE CASCADE,
  parent_id uuid,
  name text NOT NULL,
  color text NOT NULL DEFAULT '#6366f1',
  description text,
  is_group boolean NOT NULL DEFAULT false,
  group_type text,
  retired_at timestamptz,
  merged_into_id uuid,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS labels_scope_team_idx ON labels (workspace_id, scope, team_id);

CREATE TABLE IF NOT EXISTS entity_labels (
  label_id uuid NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  PRIMARY KEY (label_id, entity_type, entity_id)
);

-- 域 F：文档、模板、视图与主页资源（5 张）
CREATE TABLE IF NOT EXISTS documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title text NOT NULL,
  content text NOT NULL DEFAULT '',
  icon text DEFAULT 'file-text',
  color text,
  owner_id uuid REFERENCES users(id) ON DELETE SET NULL,
  parent_type text NOT NULL DEFAULT 'workspace',
  parent_id uuid,
  parent_document_id uuid,
  pinned boolean NOT NULL DEFAULT false,
  personal boolean NOT NULL DEFAULT false,
  trashed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_parent_idx ON documents (workspace_id, parent_type, parent_id);

CREATE TABLE IF NOT EXISTS document_shares (
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission text NOT NULL DEFAULT 'view',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, user_id)
);

CREATE TABLE IF NOT EXISTS templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  scope text NOT NULL,
  team_id uuid REFERENCES teams(id) ON DELETE SET NULL,
  project_id uuid REFERENCES projects(id) ON DELETE SET NULL,
  name text NOT NULL,
  template_description text,
  icon text,
  defaults jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS custom_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  target_type text NOT NULL,
  parent_type text NOT NULL DEFAULT 'workspace',
  parent_id uuid,
  name text NOT NULL,
  description text,
  icon text,
  filter jsonb NOT NULL DEFAULT '{}'::jsonb,
  display_options jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS home_resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  scope text NOT NULL,
  scope_id uuid NOT NULL,
  type text NOT NULL,
  parent_folder_id uuid,
  name text NOT NULL,
  url text,
  document_id uuid REFERENCES documents(id) ON DELETE CASCADE,
  is_key_document boolean NOT NULL DEFAULT false,
  sort_order double precision NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS home_resources_scope_idx ON home_resources (scope, scope_id);

-- 域 G：通知、提醒与文件存储（4 张）
CREATE TABLE IF NOT EXISTS inbox_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  type text NOT NULL,
  summary text NOT NULL,
  read_at timestamptz,
  snoozed_until_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inbox_notifications_user_idx ON inbox_notifications (user_id, archived_at);

CREATE TABLE IF NOT EXISTS reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  remind_at timestamptz NOT NULL,
  comment text,
  dismissed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  uploader_id uuid REFERENCES users(id) ON DELETE SET NULL,
  filename text NOT NULL,
  mime_type text NOT NULL DEFAULT 'application/octet-stream',
  size integer NOT NULL DEFAULT 0,
  sha256 text,
  storage_path text,
  upload_token text UNIQUE,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL DEFAULT 'Issue',
  entity_id uuid NOT NULL,
  file_id uuid REFERENCES files(id) ON DELETE SET NULL,
  url text NOT NULL,
  title text,
  subtitle text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS attachments_entity_idx ON attachments (entity_type, entity_id);

-- 域 H：自动化、代码评审、AI 技能、反馈与迁移（10 张）
CREATE TABLE IF NOT EXISTS automations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  team_id uuid REFERENCES teams(id) ON DELETE SET NULL,
  name text NOT NULL,
  description text,
  type text NOT NULL DEFAULT 'automation',
  enabled boolean NOT NULL DEFAULT true,
  agent_prompt text NOT NULL,
  condition_prompt text,
  scopes jsonb NOT NULL DEFAULT '[]'::jsonb,
  trigger jsonb,
  trigger_teams jsonb NOT NULL DEFAULT '[]'::jsonb,
  trigger_sub_teams boolean NOT NULL DEFAULT false,
  schedule jsonb,
  release_trigger jsonb,
  capabilities jsonb NOT NULL DEFAULT '{}'::jsonb,
  connectors jsonb NOT NULL DEFAULT '[]'::jsonb,
  subscriber_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS automation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  automation_id uuid NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  trigger_source text NOT NULL DEFAULT 'manual',
  status text NOT NULL DEFAULT 'simulated',
  output text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE TABLE IF NOT EXISTS repositories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  provider text NOT NULL DEFAULT 'local',
  remote_url text,
  default_branch text DEFAULT 'main',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS review_criteria (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  instructions text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  repository_scope text NOT NULL DEFAULT 'all',
  repositories jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS risk_assessment_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL UNIQUE REFERENCES workspaces(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  instructions text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS review_findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  repository_id uuid REFERENCES repositories(id) ON DELETE SET NULL,
  pr_identifier text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  rejected boolean NOT NULL DEFAULT false,
  thread_comment_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_skills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_id uuid REFERENCES users(id) ON DELETE SET NULL,
  team_id uuid REFERENCES teams(id) ON DELETE SET NULL,
  title text NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS local_feedback_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  title text NOT NULL,
  user_goal text NOT NULL,
  tool text,
  details text,
  error text,
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  operator_id uuid REFERENCES users(id) ON DELETE SET NULL,
  source_name text NOT NULL,
  conflict_policy text NOT NULL DEFAULT 'newer',
  status text NOT NULL DEFAULT 'uploaded',
  report jsonb NOT NULL DEFAULT '{}'::jsonb,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS external_id_maps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_system text NOT NULL DEFAULT 'linear',
  entity_type text NOT NULL,
  external_id text NOT NULL,
  local_id uuid NOT NULL,
  original_identifier text,
  source_updated_at timestamptz,
  import_batch_id uuid REFERENCES import_batches(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS external_id_maps_uq ON external_id_maps (source_system, entity_type, external_id);
