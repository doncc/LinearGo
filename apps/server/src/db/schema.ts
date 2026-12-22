/**
 * LinearGo 全量 44 张核心数据表 Drizzle Schema（PostgreSQL 17）
 * 与 migrations/0001_init.sql 严格一一对应，按域 A～H 组织。
 */
import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  doublePrecision,
  primaryKey,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';

// ================= 域 A：工作区、身份与认证（4 张） =================
export const workspaces = pgTable('workspaces', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  timezone: text('timezone').notNull().default('Asia/Shanghai'),
  icon: text('icon').default('layers'),
  color: text('color').default('#6366f1'),
  initialized: boolean('initialized').notNull().default(false),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  displayName: text('display_name'),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default('member'), // admin | member | guest
  avatarUrl: text('avatar_url'),
  active: boolean('active').notNull().default(true),
  isBot: boolean('is_bot').notNull().default(false),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  userAgent: text('user_agent'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const apiTokens = pgTable('api_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  tokenPrefix: text('token_prefix').notNull(),
  tokenSuffix: text('token_suffix'),
  tokenCiphertext: text('token_ciphertext'),
  tokenHash: text('token_hash').notNull().unique(),
  scope: text('scope').notNull().default('rw'), // rw | ro
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ================= 域 B：团队、状态流与分诊（5 张） =================
export const teams = pgTable(
  'teams',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    parentTeamId: uuid('parent_team_id'),
    name: text('name').notNull(),
    key: text('key').notNull(),
    description: text('description'),
    icon: text('icon').default('users'),
    color: text('color').default('#6366f1'),
    timezone: text('timezone').notNull().default('Asia/Shanghai'),
    isPrivate: boolean('is_private').notNull().default(false),
    cyclesEnabled: boolean('cycles_enabled').notNull().default(true),
    triageEnabled: boolean('triage_enabled').notNull().default(true),
    nextIssueNumber: integer('next_issue_number').notNull().default(1),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('teams_workspace_key_uq').on(t.workspaceId, t.key)]
);

export const teamMembers = pgTable(
  'team_members',
  {
    teamId: uuid('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('member'), // owner | member
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.userId] })]
);

export const workflowStates = pgTable(
  'workflow_states',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    teamId: uuid('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    type: text('type').notNull(), // triage | backlog | unstarted | started | completed | canceled
    color: text('color').notNull().default('#94a3b8'),
    description: text('description'),
    position: doublePrecision('position').notNull().default(0),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('workflow_states_team_idx').on(t.teamId)]
);

export const triageSchedules = pgTable('triage_schedules', {
  id: uuid('id').primaryKey().defaultRandom(),
  teamId: uuid('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  name: text('name').notNull().default('默认分诊值班'),
  rotationDays: integer('rotation_days').notNull().default(7),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull().defaultNow(),
  memberIds: jsonb('member_ids').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cycles = pgTable(
  'cycles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    teamId: uuid('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    name: text('name'),
    description: text('description'),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    links: jsonb('links').$type<Array<{ title?: string; url: string }>>().notNull().default([]),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('cycles_team_number_uq').on(t.teamId, t.number)]
);

// ================= 域 C：工单与协作核心（7 张） =================
export const issues = pgTable(
  'issues',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    teamId: uuid('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    identifier: text('identifier').notNull().unique(),
    title: text('title').notNull(),
    description: text('description'),
    stateId: uuid('state_id').references(() => workflowStates.id, { onDelete: 'set null' }),
    priority: integer('priority').notNull().default(0), // 0..4
    estimate: doublePrecision('estimate'),
    assigneeId: uuid('assignee_id').references(() => users.id, { onDelete: 'set null' }),
    creatorId: uuid('creator_id').references(() => users.id, { onDelete: 'set null' }),
    delegateId: uuid('delegate_id').references(() => users.id, { onDelete: 'set null' }),
    parentId: uuid('parent_id'),
    projectId: uuid('project_id'),
    milestoneId: uuid('milestone_id'),
    cycleId: uuid('cycle_id').references(() => cycles.id, { onDelete: 'set null' }),
    dueDate: text('due_date'),
    snoozedUntilAt: timestamp('snoozed_until_at', { withTimezone: true }),
    slaBreachDate: timestamp('sla_breach_date', { withTimezone: true }),
    slaType: text('sla_type'),
    sortOrder: doublePrecision('sort_order').notNull().default(0),
    links: jsonb('links').$type<Array<{ title?: string; url: string }>>().notNull().default([]),
    formFieldValues: jsonb('form_field_values').$type<Record<string, unknown>>().notNull().default({}),
    deferredMeta: jsonb('deferred_meta').$type<Record<string, unknown>>().notNull().default({}),
    synced: boolean('synced').notNull().default(true),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    trashedAt: timestamp('trashed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('issues_team_idx').on(t.teamId),
    index('issues_project_idx').on(t.projectId),
    index('issues_state_idx').on(t.stateId),
    index('issues_assignee_idx').on(t.assigneeId),
    index('issues_parent_idx').on(t.parentId),
    index('issues_lifecycle_idx').on(t.archivedAt, t.trashedAt),
  ]
);

export const issueIdentifierAliases = pgTable('issue_identifier_aliases', {
  id: uuid('id').primaryKey().defaultRandom(),
  issueId: uuid('issue_id').notNull().references(() => issues.id, { onDelete: 'cascade' }),
  oldIdentifier: text('old_identifier').notNull().unique(),
  reason: text('reason').notNull().default('team_transfer'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const issueRelations = pgTable(
  'issue_relations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceIssueId: uuid('source_issue_id').notNull().references(() => issues.id, { onDelete: 'cascade' }),
    targetIssueId: uuid('target_issue_id').notNull().references(() => issues.id, { onDelete: 'cascade' }),
    type: text('type').notNull(), // related | blocks | duplicate
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('issue_relations_uq').on(t.sourceIssueId, t.targetIssueId, t.type)]
);

export const issueSubscribers = pgTable(
  'issue_subscribers',
  {
    issueId: uuid('issue_id').notNull().references(() => issues.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull().default('subscriber'), // subscriber | shared
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.issueId, t.userId, t.kind] })]
);

export const comments = pgTable(
  'comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    entityType: text('entity_type').notNull(), // Issue | Project | Document | ProjectUpdate
    entityId: uuid('entity_id').notNull(),
    parentId: uuid('parent_id'),
    authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    resolved: boolean('resolved').notNull().default(false),
    resolvedById: uuid('resolved_by_id').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('comments_entity_idx').on(t.entityType, t.entityId)]
);

export const activityLogs = pgTable(
  'activity_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    channel: text('channel').notNull().default('web'), // web | mcp | migration
    changes: jsonb('changes').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('activity_logs_entity_idx').on(t.entityType, t.entityId, t.createdAt)]
);

export const issueDrafts = pgTable('issue_drafts', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
  creatorId: uuid('creator_id').references(() => users.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ================= 域 D：项目、里程碑与进度更新（7 张） =================
export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
    content: text('content'),
    state: text('state').notNull().default('planned'), // backlog | planned | started | paused | completed | canceled
    health: text('health').notNull().default('onTrack'), // onTrack | atRisk | offTrack
    priority: integer('priority').notNull().default(0),
    icon: text('icon').default('target'),
    color: text('color').default('#3b82f6'),
    leadId: uuid('lead_id').references(() => users.id, { onDelete: 'set null' }),
    leadTeamId: uuid('lead_team_id').references(() => teams.id, { onDelete: 'set null' }),
    startDate: text('start_date'),
    targetDate: text('target_date'),
    links: jsonb('links').$type<Array<{ title?: string; url: string }>>().notNull().default([]),
    slackChannel: jsonb('slack_channel').$type<Record<string, unknown> | null>(),
    deferredMeta: jsonb('deferred_meta').$type<Record<string, unknown>>().notNull().default({}),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    trashedAt: timestamp('trashed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('projects_workspace_slug_uq').on(t.workspaceId, t.slug)]
);

export const projectTeams = pgTable(
  'project_teams',
  {
    projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
    teamId: uuid('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.teamId] })]
);

export const projectMembers = pgTable(
  'project_members',
  {
    projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('member'),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] })]
);

export const projectMilestones = pgTable(
  'project_milestones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    targetDate: text('target_date'),
    sortOrder: doublePrecision('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('project_milestones_project_idx').on(t.projectId)]
);

export const projectUpdates = pgTable(
  'project_updates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    health: text('health').notNull().default('onTrack'),
    isDiffHidden: boolean('is_diff_hidden').notNull().default(false),
    isDraft: boolean('is_draft').notNull().default(false),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('project_updates_project_idx').on(t.projectId, t.isDraft)]
);

export const projectRelations = pgTable(
  'project_relations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceProjectId: uuid('source_project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
    targetProjectId: uuid('target_project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
    type: text('type').notNull().default('related'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('project_relations_uq').on(t.sourceProjectId, t.targetProjectId, t.type)]
);

export const projectDrafts = pgTable('project_drafts', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  creatorId: uuid('creator_id').references(() => users.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ================= 域 E：统一标签体系（2 张） =================
export const labels = pgTable(
  'labels',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull(), // issue | project | initiative
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id'),
    name: text('name').notNull(),
    color: text('color').notNull().default('#6366f1'),
    description: text('description'),
    isGroup: boolean('is_group').notNull().default(false),
    groupType: text('group_type'),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    mergedIntoId: uuid('merged_into_id'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('labels_scope_team_idx').on(t.workspaceId, t.scope, t.teamId)]
);

export const entityLabels = pgTable(
  'entity_labels',
  {
    labelId: uuid('label_id').notNull().references(() => labels.id, { onDelete: 'cascade' }),
    entityType: text('entity_type').notNull(), // issue | project | initiative
    entityId: uuid('entity_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.labelId, t.entityType, t.entityId] })]
);

// ================= 域 F：文档、模板、视图与主页资源（5 张） =================
export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    content: text('content').notNull().default(''),
    icon: text('icon').default('file-text'),
    color: text('color'),
    ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'set null' }),
    parentType: text('parent_type').notNull().default('workspace'), // workspace | team | project | personal
    parentId: uuid('parent_id'),
    parentDocumentId: uuid('parent_document_id'),
    pinned: boolean('pinned').notNull().default(false),
    personal: boolean('personal').notNull().default(false),
    trashedAt: timestamp('trashed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('documents_parent_idx').on(t.workspaceId, t.parentType, t.parentId)]
);

export const documentShares = pgTable(
  'document_shares',
  {
    documentId: uuid('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    permission: text('permission').notNull().default('view'), // view | edit
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.documentId, t.userId] })]
);

export const templates = pgTable('templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  scope: text('scope').notNull(), // issue | project | document
  teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  templateDescription: text('template_description'),
  icon: text('icon'),
  defaults: jsonb('defaults').$type<Record<string, unknown>>().notNull().default({}),
  createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const customViews = pgTable('custom_views', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  targetType: text('target_type').notNull(), // issue | project
  parentType: text('parent_type').notNull().default('workspace'), // workspace | team | user
  parentId: uuid('parent_id'),
  name: text('name').notNull(),
  description: text('description'),
  icon: text('icon'),
  filter: jsonb('filter').$type<Record<string, unknown>>().notNull().default({}),
  displayOptions: jsonb('display_options').$type<Record<string, unknown>>().notNull().default({}),
  createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const homeResources = pgTable(
  'home_resources',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull(), // team | workspace
    scopeId: uuid('scope_id').notNull(),
    type: text('type').notNull(), // folder | document | link
    parentFolderId: uuid('parent_folder_id'),
    name: text('name').notNull(),
    url: text('url'),
    documentId: uuid('document_id').references(() => documents.id, { onDelete: 'cascade' }),
    isKeyDocument: boolean('is_key_document').notNull().default(false),
    sortOrder: doublePrecision('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('home_resources_scope_idx').on(t.scope, t.scopeId)]
);

// ================= 域 G：通知、提醒与文件存储（4 张） =================
export const inboxNotifications = pgTable(
  'inbox_notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    type: text('type').notNull(),
    summary: text('summary').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    snoozedUntilAt: timestamp('snoozed_until_at', { withTimezone: true }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('inbox_notifications_user_idx').on(t.userId, t.archivedAt)]
);

export const reminders = pgTable('reminders', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  entityType: text('entity_type').notNull(),
  entityId: uuid('entity_id').notNull(),
  remindAt: timestamp('remind_at', { withTimezone: true }).notNull(),
  comment: text('comment'),
  dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const files = pgTable('files', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  uploaderId: uuid('uploader_id').references(() => users.id, { onDelete: 'set null' }),
  filename: text('filename').notNull(),
  mimeType: text('mime_type').notNull().default('application/octet-stream'),
  size: integer('size').notNull().default(0),
  sha256: text('sha256'),
  storagePath: text('storage_path'),
  uploadToken: text('upload_token').unique(),
  status: text('status').notNull().default('pending'), // pending | ready
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const attachments = pgTable(
  'attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    entityType: text('entity_type').notNull().default('Issue'),
    entityId: uuid('entity_id').notNull(),
    fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
    url: text('url').notNull(),
    title: text('title'),
    subtitle: text('subtitle'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('attachments_entity_idx').on(t.entityType, t.entityId)]
);

// ================= 域 H：自动化、代码评审、AI 技能、反馈与迁移（10 张） =================
export const automations = pgTable('automations', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  description: text('description'),
  type: text('type').notNull().default('automation'), // automation | triageAutomation
  enabled: boolean('enabled').notNull().default(true),
  agentPrompt: text('agent_prompt').notNull(),
  conditionPrompt: text('condition_prompt'),
  scopes: jsonb('scopes').$type<unknown[]>().notNull().default([]),
  trigger: jsonb('trigger').$type<Record<string, unknown> | null>(),
  triggerTeams: jsonb('trigger_teams').$type<string[]>().notNull().default([]),
  triggerSubTeams: boolean('trigger_sub_teams').notNull().default(false),
  schedule: jsonb('schedule').$type<Record<string, unknown> | null>(),
  releaseTrigger: jsonb('release_trigger').$type<Record<string, unknown> | null>(),
  capabilities: jsonb('capabilities').$type<Record<string, unknown>>().notNull().default({}),
  connectors: jsonb('connectors').$type<unknown[]>().notNull().default([]),
  subscriberIds: jsonb('subscriber_ids').$type<string[]>().notNull().default([]),
  createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const automationRuns = pgTable('automation_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  automationId: uuid('automation_id').notNull().references(() => automations.id, { onDelete: 'cascade' }),
  triggerSource: text('trigger_source').notNull().default('manual'),
  status: text('status').notNull().default('simulated'),
  output: text('output').notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
});

export const repositories = pgTable('repositories', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  provider: text('provider').notNull().default('local'), // local | github | gitlab
  remoteUrl: text('remote_url'),
  defaultBranch: text('default_branch').default('main'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const reviewCriteria = pgTable('review_criteria', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  instructions: text('instructions').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  repositoryScope: text('repository_scope').notNull().default('all'),
  repositories: jsonb('repositories').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const riskAssessmentConfigs = pgTable('risk_assessment_configs', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().unique().references(() => workspaces.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(false),
  instructions: text('instructions').notNull().default(''),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const reviewFindings = pgTable('review_findings', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  repositoryId: uuid('repository_id').references(() => repositories.id, { onDelete: 'set null' }),
  prIdentifier: text('pr_identifier').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull().default(''),
  rejected: boolean('rejected').notNull().default(false),
  threadCommentId: text('thread_comment_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const userSkills = pgTable('user_skills', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'set null' }),
  teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  body: text('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const localFeedbackReports = pgTable('local_feedback_reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  userGoal: text('user_goal').notNull(),
  tool: text('tool'),
  details: text('details'),
  error: text('error'),
  status: text('status').notNull().default('open'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const importBatches = pgTable('import_batches', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  operatorId: uuid('operator_id').references(() => users.id, { onDelete: 'set null' }),
  sourceName: text('source_name').notNull(),
  conflictPolicy: text('conflict_policy').notNull().default('newer'), // newer | source | local
  status: text('status').notNull().default('uploaded'),
  report: jsonb('report').$type<Record<string, unknown>>().notNull().default({}),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const externalIdMaps = pgTable(
  'external_id_maps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceSystem: text('source_system').notNull().default('linear'),
    entityType: text('entity_type').notNull(),
    externalId: text('external_id').notNull(),
    localId: uuid('local_id').notNull(),
    originalIdentifier: text('original_identifier'),
    sourceUpdatedAt: timestamp('source_updated_at', { withTimezone: true }),
    importBatchId: uuid('import_batch_id').references(() => importBatches.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('external_id_maps_uq').on(t.sourceSystem, t.entityType, t.externalId)]
);
