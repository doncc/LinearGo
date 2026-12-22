/**
 * 4 个外部服务依赖的局域网默认本地适配器实现
 * 后续若接入飞书/企微/GitHub/GitLab，仅需替换对应实现类，业务代码无需改动。
 */
import fs from 'node:fs';
import path from 'node:path';
import type {
  ChatChannelAdapter,
  DocumentationAdapter,
  FeedbackAdapter,
  GitReviewAdapter,
} from '@lineargo/domain';
import { db } from '../db/index.js';
import { localFeedbackReports } from '../db/schema.js';

export class LocalChatChannelAdapter implements ChatChannelAdapter {
  readonly name = 'local-chat-channel';

  async createProjectChannel(input: {
    projectId: string;
    projectName: string;
    requestedChannelName?: string | null;
  }) {
    const base = (input.requestedChannelName || input.projectName)
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'project';
    const channelId = `local_ch_${input.projectId.slice(0, 8)}`;
    return {
      channelId,
      channelName: `#${base}`,
      url: `/projects/${input.projectId}?channel=${encodeURIComponent(base)}`,
      degraded: true,
      notice: '当前未接入外部 Slack 工作区，已在本地记录模拟频道映射。',
    };
  }
}

export class LocalDocsAdapter implements DocumentationAdapter {
  readonly name = 'local-doc';
  private docsDir: string;

  constructor(docsDir?: string) {
    this.docsDir = docsDir || process.env.DOCS_DIR || path.resolve(process.cwd(), 'doc');
  }

  async search(query: string, page = 1, pageSize = 3) {
    const q = query.trim().toLowerCase();
    const results: Array<{ title: string; path: string; snippet: string; score: number }> = [];

    if (fs.existsSync(this.docsDir)) {
      const entries = fs.readdirSync(this.docsDir).filter((f) => f.endsWith('.md'));
      for (const file of entries) {
        const full = path.join(this.docsDir, file);
        const content = fs.readFileSync(full, 'utf8');
        const lower = content.toLowerCase();
        if (!q || lower.includes(q)) {
          const idx = q ? lower.indexOf(q) : 0;
          const start = Math.max(0, idx - 60);
          const end = Math.min(content.length, idx + 180);
          const count = q ? lower.split(q).length - 1 : 1;
          results.push({
            title: file.replace(/\.md$/, ''),
            path: `doc/${file}`,
            snippet: content.slice(start, end).replace(/\s+/g, ' ').trim(),
            score: count,
          });
        }
      }
    }

    results.sort((a, b) => b.score - a.score);
    const total = results.length;
    const offset = Math.max(0, (page - 1) * pageSize);
    return {
      items: results.slice(offset, offset + pageSize),
      total,
      page,
      pageSize,
    };
  }
}

export class LocalFeedbackAdapter implements FeedbackAdapter {
  readonly name = 'local-feedback-store';
  private workspaceIdProvider: () => Promise<string>;

  constructor(workspaceIdProvider: () => Promise<string>) {
    this.workspaceIdProvider = workspaceIdProvider;
  }

  async submitMissingFeature(input: {
    userId: string;
    title: string;
    userGoal: string;
    tool?: string;
    details?: string;
    error?: string;
  }) {
    const workspaceId = await this.workspaceIdProvider();
    const [row] = await db
      .insert(localFeedbackReports)
      .values({
        workspaceId,
        userId: input.userId || null,
        title: input.title,
        userGoal: input.userGoal,
        tool: input.tool || null,
        details: input.details || null,
        error: input.error || null,
        status: 'open',
      })
      .returning();
    return {
      id: row.id,
      status: row.status,
      degraded: true,
      notice: '已写入 LinearGo 本地待办反馈表（未发送到 Linear 官方后台）。',
    };
  }
}

export class LocalGitReviewAdapter implements GitReviewAdapter {
  readonly name = 'local-git-review';

  async rerunReview(input: { repositoryId?: string; prIdentifier: string }) {
    return {
      runId: `local_rev_${Date.now()}`,
      status: 'simulated',
      degraded: true,
      notice: `当前未接入外部 Git 代码托管平台，已本地记录 PR「${input.prIdentifier}」的重跑请求。`,
    };
  }
}
