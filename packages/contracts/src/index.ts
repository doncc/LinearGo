/**
 * @lineargo/contracts
 * 单一真源：导出 135 份 Linear MCP 官方工具契约快照、只读集合、实体元模型与通用类型。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const generatedDir = path.join(__dirname, 'generated');

export interface ToolContract {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  required: string[];
  topLevelTypes: Record<string, string>;
  isReadOnly: boolean;
  group: string;
  milestone: 'M2' | 'M3' | 'M4';
  adapter: 'chatChannel' | 'gitReview' | 'documentation' | 'feedback' | null;
}

export interface ContractSummary {
  extractedAt: string;
  sourceDir: string;
  total: number;
  readonlyCount: number;
  writeCount: number;
  byMilestone: Record<string, number>;
  byGroup: Record<string, number>;
  unclassified: string[];
  readonlyTools: string[];
}

export const TOOL_CATALOG: ToolContract[] = JSON.parse(
  fs.readFileSync(path.join(generatedDir, 'toolCatalog.json'), 'utf8')
);

export const CONTRACT_SUMMARY: ContractSummary = JSON.parse(
  fs.readFileSync(path.join(generatedDir, 'contractSummary.json'), 'utf8')
);

export const OFFICIAL_INSTRUCTIONS: string = fs.readFileSync(
  path.join(generatedDir, 'instructions.txt'),
  'utf8'
);

export const READONLY_TOOL_NAMES = new Set(CONTRACT_SUMMARY.readonlyTools);

export const READONLY_TOOL_CATALOG: ToolContract[] = TOOL_CATALOG.filter((t) => t.isReadOnly);

// 工单状态分类（与 Linear workflow state type 严格对齐）
export const WORKFLOW_STATE_TYPES = [
  'triage',
  'backlog',
  'unstarted',
  'started',
  'completed',
  'canceled',
] as const;
export type WorkflowStateType = (typeof WORKFLOW_STATE_TYPES)[number];

// 标签与模板作用域
export const LABEL_SCOPES = ['issue', 'project', 'initiative'] as const;
export type LabelScope = (typeof LABEL_SCOPES)[number];

export const TEMPLATE_SCOPES = ['issue', 'project', 'document'] as const;
export type TemplateScope = (typeof TEMPLATE_SCOPES)[number];

// 实体检索枚举（完全对齐 SearchEntities.entityType 的 17 个枚举值）
export const SEARCH_ENTITY_TYPES = [
  'Combined',
  'Issue',
  'IssueDraft',
  'Project',
  'ProjectDraft',
  'Initiative',
  'Document',
  'PullRequest',
  'User',
  'Team',
  'IssueLabel',
  'ProjectLabel',
  'Customer',
  'Release',
  'ReleasePipeline',
  'AiPrompt',
  'CustomView',
] as const;
export type SearchEntityType = (typeof SEARCH_ENTITY_TYPES)[number];

// 延后功能对应的枚举（合法受理，返回明确降级空结果）
export const DEFERRED_ENTITY_TYPES = new Set<string>([
  'Initiative',
  'Customer',
  'Release',
  'ReleasePipeline',
]);

// DescribeEntityTypes 统一实体元模型（同时驱动筛选提示与自描述）
export interface EntityFieldDescriptor {
  name: string;
  type: string;
  filterable?: boolean;
  filterOperators?: string[];
  description: string;
  entityType?: string;
}

export interface EntityTypeDescriptor {
  type: string;
  implemented: boolean;
  summary: string;
  fields: EntityFieldDescriptor[];
}

const COMMON_STR_OPS = ['eq', 'neq', 'contains', 'containsIgnoreCase', 'startsWith', 'in', 'null'];
const COMMON_DATE_OPS = ['eq', 'gt', 'gte', 'lt', 'lte', 'null'];
const COMMON_NUM_OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'null'];
const COMMON_ID_OPS = ['eq', 'neq', 'in', 'nin', 'null'];

export const ENTITY_TYPE_DESCRIPTORS: Record<string, EntityTypeDescriptor> = {
  Issue: {
    type: 'Issue',
    implemented: true,
    summary: '工单（含子工单、状态、优先级、标签、周期、项目、里程碑）',
    fields: [
      { name: 'id', type: 'uuid', filterable: true, filterOperators: COMMON_ID_OPS, description: '工单唯一 ID' },
      { name: 'identifier', type: 'string', filterable: true, filterOperators: COMMON_STR_OPS, description: '短编号，如 ENG-123' },
      { name: 'title', type: 'string', filterable: true, filterOperators: COMMON_STR_OPS, description: '工单标题' },
      { name: 'description', type: 'markdown', filterable: true, filterOperators: COMMON_STR_OPS, description: 'Markdown 描述' },
      { name: 'priority', type: 'number', filterable: true, filterOperators: COMMON_NUM_OPS, description: '优先级 0=无 1=紧急 2=高 3=中 4=低' },
      { name: 'estimate', type: 'number', filterable: true, filterOperators: COMMON_NUM_OPS, description: '估算点数' },
      { name: 'dueDate', type: 'date', filterable: true, filterOperators: COMMON_DATE_OPS, description: '截止日期' },
      { name: 'team', type: 'Team', filterable: true, filterOperators: COMMON_ID_OPS, description: '所属团队', entityType: 'Team' },
      { name: 'state', type: 'WorkflowState', filterable: true, filterOperators: COMMON_ID_OPS, description: '工作流状态', entityType: 'WorkflowState' },
      { name: 'assignee', type: 'User', filterable: true, filterOperators: COMMON_ID_OPS, description: '负责人', entityType: 'User' },
      { name: 'creator', type: 'User', filterable: true, filterOperators: COMMON_ID_OPS, description: '创建人', entityType: 'User' },
      { name: 'project', type: 'Project', filterable: true, filterOperators: COMMON_ID_OPS, description: '所属项目', entityType: 'Project' },
      { name: 'milestone', type: 'ProjectMilestone', filterable: true, filterOperators: COMMON_ID_OPS, description: '项目里程碑', entityType: 'ProjectMilestone' },
      { name: 'cycle', type: 'Cycle', filterable: true, filterOperators: COMMON_ID_OPS, description: '迭代周期', entityType: 'Cycle' },
      { name: 'parent', type: 'Issue', filterable: true, filterOperators: COMMON_ID_OPS, description: '父工单', entityType: 'Issue' },
      { name: 'labels', type: 'IssueLabel[]', filterable: true, filterOperators: ['some', 'every', 'in', 'null'], description: '工单标签列表', entityType: 'IssueLabel' },
      { name: 'comments', type: 'Comment[]', description: '评论列表' },
      { name: 'attachments', type: 'Attachment[]', description: '附件与资源链接' },
      { name: 'createdAt', type: 'datetime', filterable: true, filterOperators: COMMON_DATE_OPS, description: '创建时间' },
      { name: 'updatedAt', type: 'datetime', filterable: true, filterOperators: COMMON_DATE_OPS, description: '更新时间' },
      { name: 'archivedAt', type: 'datetime', filterable: true, filterOperators: COMMON_DATE_OPS, description: '归档时间' },
      { name: 'trashedAt', type: 'datetime', filterable: true, filterOperators: COMMON_DATE_OPS, description: '回收站删除时间' },
    ],
  },
  Project: {
    type: 'Project',
    implemented: true,
    summary: '项目（跨团队、里程碑、健康状态与进度更新）',
    fields: [
      { name: 'id', type: 'uuid', filterable: true, filterOperators: COMMON_ID_OPS, description: '项目 ID' },
      { name: 'name', type: 'string', filterable: true, filterOperators: COMMON_STR_OPS, description: '项目名称' },
      { name: 'slug', type: 'string', filterable: true, filterOperators: COMMON_STR_OPS, description: '项目短名' },
      { name: 'description', type: 'string', filterable: true, filterOperators: COMMON_STR_OPS, description: '项目摘要' },
      { name: 'content', type: 'markdown', filterable: true, filterOperators: COMMON_STR_OPS, description: '项目详细正文' },
      { name: 'state', type: 'string', filterable: true, filterOperators: COMMON_STR_OPS, description: '状态' },
      { name: 'health', type: 'string', filterable: true, filterOperators: COMMON_STR_OPS, description: '健康度' },
      { name: 'priority', type: 'number', filterable: true, filterOperators: COMMON_NUM_OPS, description: '优先级' },
      { name: 'lead', type: 'User', filterable: true, filterOperators: COMMON_ID_OPS, description: '负责人', entityType: 'User' },
      { name: 'startDate', type: 'date', filterable: true, filterOperators: COMMON_DATE_OPS, description: '开始日期' },
      { name: 'targetDate', type: 'date', filterable: true, filterOperators: COMMON_DATE_OPS, description: '目标日期' },
      { name: 'labels', type: 'ProjectLabel[]', filterable: true, filterOperators: ['some', 'in', 'null'], description: '项目标签', entityType: 'ProjectLabel' },
      { name: 'milestones', type: 'ProjectMilestone[]', description: '里程碑列表' },
      { name: 'createdAt', type: 'datetime', filterable: true, filterOperators: COMMON_DATE_OPS, description: '创建时间' },
      { name: 'updatedAt', type: 'datetime', filterable: true, filterOperators: COMMON_DATE_OPS, description: '更新时间' },
    ],
  },
  Team: {
    type: 'Team',
    implemented: true,
    summary: '团队与成员',
    fields: [
      { name: 'id', type: 'uuid', filterable: true, filterOperators: COMMON_ID_OPS, description: '团队 ID' },
      { name: 'key', type: 'string', filterable: true, filterOperators: COMMON_STR_OPS, description: '团队短键（最长 7 位）' },
      { name: 'name', type: 'string', filterable: true, filterOperators: COMMON_STR_OPS, description: '团队名称' },
      { name: 'description', type: 'string', filterable: true, filterOperators: COMMON_STR_OPS, description: '团队说明' },
      { name: 'private', type: 'boolean', filterable: true, filterOperators: ['eq'], description: '是否私有' },
      { name: 'cyclesEnabled', type: 'boolean', description: '是否开启迭代周期' },
      { name: 'triageEnabled', type: 'boolean', description: '是否开启分诊' },
    ],
  },
  User: {
    type: 'User',
    implemented: true,
    summary: '工作区成员',
    fields: [
      { name: 'id', type: 'uuid', filterable: true, filterOperators: COMMON_ID_OPS, description: '用户 ID' },
      { name: 'name', type: 'string', filterable: true, filterOperators: COMMON_STR_OPS, description: '显示名' },
      { name: 'email', type: 'string', filterable: true, filterOperators: COMMON_STR_OPS, description: '邮箱' },
      { name: 'role', type: 'string', description: '角色 admin/member/guest' },
      { name: 'active', type: 'boolean', description: '是否启用' },
    ],
  },
  Document: {
    type: 'Document',
    implemented: true,
    summary: '团队/项目/工作区/个人文档',
    fields: [
      { name: 'id', type: 'uuid', filterable: true, filterOperators: COMMON_ID_OPS, description: '文档 ID' },
      { name: 'title', type: 'string', filterable: true, filterOperators: COMMON_STR_OPS, description: '标题' },
      { name: 'content', type: 'markdown', filterable: true, filterOperators: COMMON_STR_OPS, description: 'Markdown 正文' },
      { name: 'owner', type: 'User', description: '作者', entityType: 'User' },
      { name: 'pinned', type: 'boolean', description: '是否置顶' },
      { name: 'createdAt', type: 'datetime', description: '创建时间' },
      { name: 'updatedAt', type: 'datetime', description: '更新时间' },
    ],
  },
  Comment: {
    type: 'Comment',
    implemented: true,
    summary: '评论与讨论串',
    fields: [
      { name: 'id', type: 'uuid', description: '评论 ID' },
      { name: 'body', type: 'markdown', description: '评论正文' },
      { name: 'author', type: 'User', description: '作者', entityType: 'User' },
      { name: 'resolved', type: 'boolean', description: '是否已解决' },
      { name: 'createdAt', type: 'datetime', description: '创建时间' },
    ],
  },
  Cycle: {
    type: 'Cycle',
    implemented: true,
    summary: '团队迭代周期',
    fields: [
      { name: 'id', type: 'uuid', description: '周期 ID' },
      { name: 'number', type: 'number', description: '周期序号' },
      { name: 'name', type: 'string', description: '周期名称' },
      { name: 'startsAt', type: 'datetime', description: '开始时间' },
      { name: 'endsAt', type: 'datetime', description: '结束时间' },
    ],
  },
  IssueLabel: {
    type: 'IssueLabel',
    implemented: true,
    summary: '工单标签',
    fields: [
      { name: 'id', type: 'uuid', description: '标签 ID' },
      { name: 'name', type: 'string', filterable: true, filterOperators: COMMON_STR_OPS, description: '名称' },
      { name: 'color', type: 'string', description: '颜色' },
      { name: 'isGroup', type: 'boolean', description: '是否为分组' },
      { name: 'retiredAt', type: 'datetime', description: '停用时间' },
    ],
  },
  ProjectLabel: {
    type: 'ProjectLabel',
    implemented: true,
    summary: '项目标签',
    fields: [
      { name: 'id', type: 'uuid', description: '标签 ID' },
      { name: 'name', type: 'string', filterable: true, filterOperators: COMMON_STR_OPS, description: '名称' },
      { name: 'color', type: 'string', description: '颜色' },
      { name: 'retiredAt', type: 'datetime', description: '停用时间' },
    ],
  },
  InitiativeLabel: {
    type: 'InitiativeLabel',
    implemented: true,
    summary: '倡议标签（倡议本体延后）',
    fields: [
      { name: 'id', type: 'uuid', description: '标签 ID' },
      { name: 'name', type: 'string', description: '名称' },
      { name: 'color', type: 'string', description: '颜色' },
    ],
  },
  CustomView: {
    type: 'CustomView',
    implemented: true,
    summary: '自定义筛选视图（工单/项目）',
    fields: [
      { name: 'id', type: 'uuid', description: '视图 ID' },
      { name: 'name', type: 'string', description: '名称' },
      { name: 'targetType', type: 'string', description: '目标类型 issue/project' },
      { name: 'filter', type: 'object', description: '筛选 AST' },
    ],
  },
  AiPrompt: {
    type: 'AiPrompt',
    implemented: true,
    summary: '可复用 AI 技能',
    fields: [
      { name: 'id', type: 'uuid', description: '技能 ID' },
      { name: 'title', type: 'string', description: '标题' },
      { name: 'body', type: 'markdown', description: '指令正文' },
    ],
  },
  IssueDraft: {
    type: 'IssueDraft',
    implemented: true,
    summary: '工单草稿',
    fields: [
      { name: 'id', type: 'uuid', description: '草稿 ID' },
      { name: 'title', type: 'string', description: '标题' },
    ],
  },
  ProjectDraft: {
    type: 'ProjectDraft',
    implemented: true,
    summary: '项目草稿',
    fields: [
      { name: 'id', type: 'uuid', description: '草稿 ID' },
      { name: 'name', type: 'string', description: '名称' },
    ],
  },
  PullRequest: {
    type: 'PullRequest',
    implemented: true,
    summary: '本地适配器托管的评审记录（未接外部 Git 时使用本地数据）',
    fields: [
      { name: 'id', type: 'uuid', description: '评审记录 ID' },
      { name: 'title', type: 'string', description: 'PR 标题' },
      { name: 'rejected', type: 'boolean', description: '是否驳回' },
    ],
  },
  Initiative: {
    type: 'Initiative',
    implemented: false,
    summary: '延后模块：战略倡议本体暂未启用',
    fields: [],
  },
  Customer: {
    type: 'Customer',
    implemented: false,
    summary: '延后模块：客户档案暂未启用',
    fields: [],
  },
  Release: {
    type: 'Release',
    implemented: false,
    summary: '延后模块：发布版本暂未启用',
    fields: [],
  },
  ReleasePipeline: {
    type: 'ReleasePipeline',
    implemented: false,
    summary: '延后模块：发布流水线暂未启用',
    fields: [],
  },
};

export const BUILTIN_ICONS = [
  'circle', 'square', 'triangle', 'star', 'flag', 'bug', 'zap', 'target',
  'layers', 'folder', 'file-text', 'rocket', 'wrench', 'shield', 'cpu',
  'database', 'code', 'git-branch', 'calendar', 'clock', 'inbox', 'users',
  'tag', 'bookmark', 'check-circle', 'alert-circle',
] as const;

export const BUILTIN_COLORS = [
  { name: 'Slate', value: '#64748b' },
  { name: 'Indigo', value: '#6366f1' },
  { name: 'Blue', value: '#3b82f6' },
  { name: 'Cyan', value: '#06b6d4' },
  { name: 'Emerald', value: '#10b981' },
  { name: 'Amber', value: '#f59e0b' },
  { name: 'Orange', value: '#f97316' },
  { name: 'Rose', value: '#f43f5e' },
  { name: 'Violet', value: '#8b5cf6' },
] as const;

export const SKILL_GUIDES: Record<string, string> = {
  'entity-filtering': `# 实体筛选指南（LinearGo 局域网版）

使用 ListIssues、ListProjects 或自定义视图时，filter 支持按字段组合对象过滤：
- 等值 / 不等：{ title: { containsIgnoreCase: "登录" } }、{ priority: { eq: 1 } }
- 集合匹配：{ priority: { in: [1, 2] } }、{ labels: { some: { name: { eq: "Bug" } } } }
- 空值判断：{ assignee: { null: true } }
- 逻辑组合：{ and: [...], or: [...], not: {...} }
- 日期比较：{ updatedAt: { gte: "2026-01-01T00:00:00Z" } }

使用 archiveMode 控制生命周期：active（默认）/ archived / trashed / all。
使用 select 裁剪返回字段；字符串或列表字段支持 { offset, limit, grep } 分页检索。`,
  'custom-views': `# 自定义筛选视图指南（LinearGo 局域网版）

支持创建 IssueView 与 ProjectView：
- parent 支持指向 User、Team 或 Workspace。
- filter 结构与 ListIssues / ListProjects 完全一致。
- displayOptions 保存布局（list / board / table）、分组字段、排序方向等，前端打开即自动还原。`,
};
