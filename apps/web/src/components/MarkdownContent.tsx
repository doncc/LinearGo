/**
 * 统一 Markdown 渲染组件（GFM + 单换行保留）
 * 安全策略：不启用原始 HTML 解析，链接协议由 react-markdown 默认过滤，外链新窗口打开。
 */
import ReactMarkdown from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';

export function MarkdownContent({
  content,
  compact = false,
  className = '',
}: {
  content?: string | null;
  compact?: boolean;
  className?: string;
}) {
  if (!content || !content.trim()) return null;

  return (
    <div className={`md-content ${compact ? 'md-content-compact' : ''} ${className}`.trim()}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkBreaks]}
        components={{
          a: ({ children, href }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className="md-table-wrap">
              <table>{children}</table>
            </div>
          ),
          input: ({ type, checked }) => {
            if (type === 'checkbox') {
              return (
                <input
                  type="checkbox"
                  checked={Boolean(checked)}
                  readOnly
                  tabIndex={-1}
                  className="md-task-checkbox"
                />
              );
            }
            return null;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
