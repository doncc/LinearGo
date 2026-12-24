/**
 * 项目详情展示与实时元数据同步纯辅助模块（无 DOM / React 依赖，供前端与单测共用）
 */

const META_ENTITY_TYPES = new Set([
  'Team',
  'Project',
  'ProjectMilestone',
  'Label',
  'User',
]);

/**
 * 判断 SSE 变更事件是否需要重新拉取团队/项目/成员/标签等全局元数据缓存
 * - 团队、项目、里程碑、标签、成员变化或缺少实体类型时返回 true
 * - 仅工单或评论变化时返回 false，避免批量建单时触发多余元数据请求风暴
 */
export function shouldReloadMetaForEvent(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return true;
  const entityType = (payload as { entityType?: unknown }).entityType;
  if (typeof entityType !== 'string' || !entityType.trim()) return true;
  return META_ENTITY_TYPES.has(entityType);
}

/**
 * 汇总项目关联工单的数量与完成进度
 */
export function buildProjectIssueSummary(
  issues: Array<{ state?: { type?: string | null } | null }>
): { total: number; completed: number; active: number } {
  let completed = 0;
  for (const iss of issues) {
    if (iss.state?.type === 'completed') completed++;
  }
  return {
    total: issues.length,
    completed,
    active: issues.length - completed,
  };
}
