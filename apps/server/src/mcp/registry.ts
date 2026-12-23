/**
 * 声明式 MCP 工具注册表（Registry Pattern）
 * 单一真源：从 TOOL_CATALOG（135 份基准契约）驱动 /mcp（135 个）与 /mcp/readonly（43 个）双端点。
 */
import { TOOL_CATALOG, type ToolContract } from '@lineargo/contracts';
import type { AuthContext } from '../services/context.js';
import * as core from '../services/coreService.js';
import * as plan from '../services/planningService.js';
import * as ops from '../services/opsService.js';

export type ToolHandler = (ctx: AuthContext, args: Record<string, unknown>) => Promise<unknown>;

// 全量 135 个工具到领域服务方法的映射表（零重复逻辑）
export const TOOL_HANDLERS: Record<string, ToolHandler> = {
  // ===== M2: 用户与团队成员（10） =====
  GetCurrentUser: (ctx) => core.getCurrentUser(ctx),
  ListUsers: (ctx, a) => core.listUsers(ctx, { ...a, orderBy: a.orderBy ?? 'updatedAt', paginate: true }),
  CreateTeam: (ctx, a) => core.createTeam(ctx, a),
  ListTeams: (ctx, a) => core.listTeams(ctx, { ...a, paginate: true }),
  UpdateTeam: (ctx, a) => core.updateTeam(ctx, a),
  ListTeamMembers: (ctx, a) => core.listTeamMembers(ctx, a),
  AddTeamMember: (ctx, a) => core.addTeamMember(ctx, a),
  BulkAddTeamMember: (ctx, a) => core.bulkAddTeamMember(ctx, a),
  UpdateTeamMemberRole: (ctx, a) => core.updateTeamMemberRole(ctx, a),
  RemoveTeamMember: (ctx, a) => core.removeTeamMember(ctx, a),

  // ===== M2: 工单核心（8） =====
  CreateIssue: (ctx, a) => core.createIssue(ctx, a),
  ListIssues: (ctx, a) => core.listIssues(ctx, a),
  UpdateIssue: (ctx, a) => core.updateIssue(ctx, a),
  BulkUpdateIssue: (ctx, a) => core.bulkUpdateIssue(ctx, a),
  DeleteIssue: (ctx, a) => core.deleteIssue(ctx, a),
  RestoreIssue: (ctx, a) => core.restoreIssue(ctx, a),
  QueryIssueActivity: (ctx, a) => core.queryIssueActivity(ctx, a),
  SuggestIssueProperties: (ctx, a) => core.suggestIssueProperties(ctx, a),

  // ===== M2: 评论与讨论串（4） =====
  PostComment: (ctx, a) => core.postComment(ctx, a),
  EditComment: (ctx, a) => core.editComment(ctx, a),
  DeleteComment: (ctx, a) => core.deleteComment(ctx, a),
  ResolveComment: (ctx, a) => core.resolveComment(ctx, a),

  // ===== M2: 迭代周期与分诊（3） =====
  ListCycles: (ctx, a) => core.listCycles(ctx, a),
  UpdateCycle: (ctx, a) => core.updateCycle(ctx, a),
  CheckTriageResponsibility: (ctx, a) => core.checkTriageResponsibility(ctx, a),

  // ===== M3: 项目与里程碑（12） =====
  CreateProject: (ctx, a) => plan.createProject(ctx, a),
  ListProjects: (ctx, a) => plan.listProjects(ctx, a),
  AggregateProjects: (ctx, a) => plan.aggregateProjects(ctx, a),
  UpdateProject: (ctx, a) => plan.updateProject(ctx, a),
  DeleteProject: (ctx, a) => plan.deleteProject(ctx, a),
  RestoreProject: (ctx, a) => plan.restoreProject(ctx, a),
  SuggestProjectProperties: (ctx, a) => plan.suggestProjectProperties(ctx, a),
  QueryProjectActivity: (ctx, a) => plan.queryProjectActivity(ctx, a),
  CreateProjectSlackChannel: (ctx, a) => plan.createProjectSlackChannel(ctx, a),
  CreateProjectMilestone: (ctx, a) => plan.createProjectMilestone(ctx, a),
  UpdateProjectMilestone: (ctx, a) => plan.updateProjectMilestone(ctx, a),
  DeleteProjectMilestone: (ctx, a) => plan.deleteProjectMilestone(ctx, a),

  // ===== M3: 项目进度更新与草稿（7） =====
  ListProjectUpdates: (ctx, a) => plan.listProjectUpdates(ctx, a),
  CreateProjectUpdate: (ctx, a) => plan.createProjectUpdate(ctx, a),
  UpdateProjectUpdate: (ctx, a) => plan.updateProjectUpdate(ctx, a),
  DeleteProjectUpdate: (ctx, a) => plan.deleteProjectUpdate(ctx, a),
  GetProjectUpdateDraft: (ctx, a) => plan.getProjectUpdateDraft(ctx, a),
  UpsertProjectUpdateDraft: (ctx, a) => plan.upsertProjectUpdateDraft(ctx, a),
  DeleteProjectUpdateDraft: (ctx, a) => plan.deleteProjectUpdateDraft(ctx, a),

  // ===== M3: 三套标签体系（21） =====
  CreateIssueLabel: (ctx, a) => plan.createLabelByScope(ctx, 'issue', a),
  ListIssueLabels: (ctx, a) => plan.listLabelsByScope(ctx, 'issue', a),
  UpdateIssueLabel: (ctx, a) => plan.updateLabelByScope(ctx, 'issue', a),
  MergeIssueLabels: (ctx, a) => plan.mergeLabelsByScope(ctx, 'issue', a),
  RetireIssueLabel: (ctx, a) => plan.retireLabelByScope(ctx, 'issue', a),
  RestoreIssueLabel: (ctx, a) => plan.restoreLabelByScope(ctx, 'issue', a),
  DeleteIssueLabel: (ctx, a) => plan.deleteLabelByScope(ctx, 'issue', a),

  CreateProjectLabel: (ctx, a) => plan.createLabelByScope(ctx, 'project', a),
  ListProjectLabels: (ctx, a) => plan.listLabelsByScope(ctx, 'project', a),
  UpdateProjectLabel: (ctx, a) => plan.updateLabelByScope(ctx, 'project', a),
  MergeProjectLabels: (ctx, a) => plan.mergeLabelsByScope(ctx, 'project', a),
  RetireProjectLabel: (ctx, a) => plan.retireLabelByScope(ctx, 'project', a),
  RestoreProjectLabel: (ctx, a) => plan.restoreLabelByScope(ctx, 'project', a),
  DeleteProjectLabel: (ctx, a) => plan.deleteLabelByScope(ctx, 'project', a),

  CreateInitiativeLabel: (ctx, a) => plan.createLabelByScope(ctx, 'initiative', a),
  ListInitiativeLabels: (ctx, a) => plan.listLabelsByScope(ctx, 'initiative', a),
  UpdateInitiativeLabel: (ctx, a) => plan.updateLabelByScope(ctx, 'initiative', a),
  MergeInitiativeLabels: (ctx, a) => plan.mergeLabelsByScope(ctx, 'initiative', a),
  RetireInitiativeLabel: (ctx, a) => plan.retireLabelByScope(ctx, 'initiative', a),
  RestoreInitiativeLabel: (ctx, a) => plan.restoreLabelByScope(ctx, 'initiative', a),
  DeleteInitiativeLabel: (ctx, a) => plan.deleteLabelByScope(ctx, 'initiative', a),

  // ===== M3: 文档管理（8） =====
  CreateDocument: (ctx, a) => plan.createDocument(ctx, a),
  ListDocuments: (ctx, a) => plan.listDocuments(ctx, a),
  UpdateDocument: (ctx, a) => plan.updateDocument(ctx, a),
  DeleteDocument: (ctx, a) => plan.deleteDocument(ctx, a),
  RestoreDocument: (ctx, a) => plan.restoreDocument(ctx, a),
  PinDocument: (ctx, a) => plan.pinDocument(ctx, a),
  ShareDocument: (ctx, a) => plan.shareDocument(ctx, a),
  SuggestDocumentProperties: (ctx, a) => plan.suggestDocumentProperties(ctx, a),

  // ===== M3: 三套模板（10） =====
  CreateIssueTemplate: (ctx, a) => plan.createTemplateByScope(ctx, 'issue', a),
  ListIssueTemplates: (ctx) => plan.listTemplatesByScope(ctx, 'issue'),
  UpdateIssueTemplate: (ctx, a) => plan.updateTemplateByScope(ctx, 'issue', a),
  CreateProjectTemplate: (ctx, a) => plan.createTemplateByScope(ctx, 'project', a),
  ListProjectTemplates: (ctx) => plan.listTemplatesByScope(ctx, 'project'),
  UpdateProjectTemplate: (ctx, a) => plan.updateTemplateByScope(ctx, 'project', a),
  CreateDocumentTemplate: (ctx, a) => plan.createTemplateByScope(ctx, 'document', a),
  ListDocumentTemplates: (ctx) => plan.listTemplatesByScope(ctx, 'document'),
  UpdateDocumentTemplate: (ctx, a) => plan.updateTemplateByScope(ctx, 'document', a),
  DeleteDocumentTemplate: (ctx, a) => plan.deleteTemplateByScope(ctx, 'document', a),

  // ===== M3: 两套自定义视图（8） =====
  CreateIssueView: (ctx, a) => plan.createCustomViewByType(ctx, 'issue', a),
  ListIssueViews: (ctx) => plan.listCustomViewsByType(ctx, 'issue'),
  UpdateIssueView: (ctx, a) => plan.updateCustomViewByType(ctx, 'issue', a),
  DeleteIssueView: (ctx, a) => plan.deleteCustomViewByType(ctx, 'issue', a),
  CreateProjectView: (ctx, a) => plan.createCustomViewByType(ctx, 'project', a),
  ListProjectViews: (ctx) => plan.listCustomViewsByType(ctx, 'project'),
  UpdateProjectView: (ctx, a) => plan.updateCustomViewByType(ctx, 'project', a),
  DeleteProjectView: (ctx, a) => plan.deleteCustomViewByType(ctx, 'project', a),

  // ===== M3: 团队与工作区主页资源（8） =====
  CreateTeamResource: (ctx, a) => plan.createResourceByScope(ctx, 'team', a),
  ListTeamResources: (ctx, a) => plan.listResourcesByScope(ctx, 'team', a),
  UpdateTeamResource: (ctx, a) => plan.updateResourceByScope(ctx, 'team', a),
  DeleteTeamResource: (ctx, a) => plan.deleteResourceByScope(ctx, 'team', a),
  CreateWorkspaceResource: (ctx, a) => plan.createResourceByScope(ctx, 'workspace', a),
  ListWorkspaceResources: (ctx, a) => plan.listResourcesByScope(ctx, 'workspace', a),
  UpdateWorkspaceResource: (ctx, a) => plan.updateResourceByScope(ctx, 'workspace', a),
  DeleteWorkspaceResource: (ctx, a) => plan.deleteResourceByScope(ctx, 'workspace', a),

  // ===== M4: 检索与结构描述（3） =====
  SearchEntities: (ctx, a) => ops.searchEntities(ctx, a),
  RetrieveEntities: (ctx, a) => ops.retrieveEntities(ctx, a),
  DescribeEntityTypes: (_ctx, a) => ops.describeEntityTypes(a),

  // ===== M4: 收件箱与提醒（3） =====
  ListInboxNotifications: (ctx, a) => ops.listInboxNotifications(ctx, a),
  UpdateInboxNotification: (ctx, a) => ops.updateInboxNotification(ctx, a),
  SetReminder: (ctx, a) => ops.setReminder(ctx, a),

  // ===== M4: 文件与图片（7） =====
  PrepareFileUpload: (ctx, a) => ops.prepareFileUpload(ctx, a),
  CreateAttachmentFromUpload: (ctx, a) => ops.createAttachmentFromUpload(ctx, a),
  DeleteAttachment: (ctx, a) => ops.deleteAttachment(ctx, a),
  CreateFile: (ctx, a) => ops.createFileFromContent(ctx, a),
  ReadFile: (ctx, a) => ops.readFileMeta(ctx, a),
  ExtractImages: (_ctx, a) => ops.extractImages(a),
  ViewImage: (_ctx, a) => ops.viewImage(a),

  // ===== M4: 辅助与说明（4） =====
  SuggestIconProperties: () => ops.suggestIconProperties(),
  ReadSkillGuide: (_ctx, a) => ops.readSkillGuide(a),
  SearchDocumentation: (_ctx, a) => ops.searchDocumentation(a),
  ReportMissingFeature: (ctx, a) => ops.reportMissingFeature(ctx, a),

  // ===== M4: 自动化规则（7） =====
  ListAutomations: (ctx) => ops.listAutomations(ctx),
  ListAutomationRepositories: (ctx) => ops.listAutomationRepositories(ctx),
  CreateAutomation: (ctx, a) => ops.createAutomation(ctx, a),
  EditAutomation: (ctx, a) => ops.editAutomation(ctx, a),
  UpdateAutomation: (ctx, a) => ops.updateAutomation(ctx, a),
  RunAutomation: (ctx, a) => ops.runAutomation(ctx, a),
  DeleteAutomation: (ctx, a) => ops.deleteAutomation(ctx, a),

  // ===== M4: 代码评审（7） =====
  ListReviewCriteria: (ctx) => ops.listReviewCriteria(ctx),
  SaveReviewCriterion: (ctx, a) => ops.saveReviewCriterion(ctx, a),
  DeleteReviewCriterion: (ctx, a) => ops.deleteReviewCriterion(ctx, a),
  GetRiskAssessment: (ctx) => ops.getRiskAssessment(ctx),
  UpdateRiskAssessment: (ctx, a) => ops.updateRiskAssessment(ctx, a),
  RerunPullRequestReview: (ctx, a) => ops.rerunPullRequestReview(ctx, a),
  UpdatePullRequestReviewFinding: (ctx, a) => ops.updatePullRequestReviewFinding(ctx, a),

  // ===== M4: 可复用 AI 技能（5） =====
  ListUserSkills: (ctx) => ops.listUserSkills(ctx),
  CreateUserSkill: (ctx, a) => ops.createUserSkill(ctx, a),
  UpdateUserSkill: (ctx, a) => ops.updateUserSkill(ctx, a),
  DeleteUserSkill: (ctx, a) => ops.deleteUserSkill(ctx, a),
  ListEligibleTeamsForSkillSharing: (ctx) => ops.listEligibleTeamsForSkillSharing(ctx),
};

export function getRegisteredTools(readonlyOnly: boolean): ToolContract[] {
  return readonlyOnly ? TOOL_CATALOG.filter((t) => t.isReadOnly) : TOOL_CATALOG;
}

export function getToolCoverageReport() {
  const missing = TOOL_CATALOG.filter((t) => !(t.name in TOOL_HANDLERS)).map((t) => t.name);
  const extra = Object.keys(TOOL_HANDLERS).filter((k) => !TOOL_CATALOG.some((t) => t.name === k));
  return {
    totalCatalog: TOOL_CATALOG.length,
    totalHandlers: Object.keys(TOOL_HANDLERS).length,
    readonlyCount: TOOL_CATALOG.filter((t) => t.isReadOnly).length,
    writeCount: TOOL_CATALOG.filter((t) => !t.isReadOnly).length,
    missing,
    extra,
    tools: TOOL_CATALOG.map((t) => ({
      name: t.name,
      group: t.group,
      milestone: t.milestone,
      isReadOnly: t.isReadOnly,
      adapter: t.adapter,
      ready: t.name in TOOL_HANDLERS,
    })),
  };
}
