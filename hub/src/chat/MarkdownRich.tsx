import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useMemo } from 'react';
import { cn } from '@/lib/utils';
import { IssueKeyLink } from './IssueKeyLink';
import { ISSUE_LINK, remarkIssueKeys, type IssueRef } from './issueKeys';
import { Wide } from './Wide';

const NO_ISSUES: ReadonlyMap<string, IssueRef> = new Map();

/** A link in a message or comment. */
const LINK = 'text-foreground underline decoration-subtle-foreground underline-offset-2 hover:decoration-foreground';

const MENTION = /<@([a-z0-9]{10,64})>/g;

/** Markdown with @mentions and issue keys. No raw HTML, and links open in a new tab. */
export function MarkdownRich({
  body,
  names = {},
  className,
  issues = NO_ISSUES,
  workspaceId = '',
}: {
  body: string;
  names?: Record<string, string>;
  className?: string;
  /** Keys that name an issue the reader may see, which become links. Others stay text. */
  issues?: ReadonlyMap<string, IssueRef>;
  workspaceId?: string;
}) {
  const plugins = useMemo(() => [remarkGfm, remarkIssueKeys(issues)], [issues]);
  const text = body.replace(MENTION, (_, id: string) => `[@${(names[id] ?? 'someone').replace(/[[\]]/g, '')}](mention:${id})`);
  return (
    <div className={cn('prose-chat', className)}>
      <ReactMarkdown
        remarkPlugins={plugins}
        urlTransform={(url) => (url.startsWith('mention:') || url.startsWith(ISSUE_LINK) ? url : defaultUrlTransform(url))}
        components={{
          pre({ children }) {
            return <Wide kind="code">{children}</Wide>;
          },
          table({ children }) {
            return <Wide kind="table">{children}</Wide>;
          },
          a({ href, children }) {
            if (href?.startsWith('mention:')) {
              return <span className="rounded-xs bg-fill-selected px-1 font-medium text-foreground">{children}</span>;
            }
            if (href?.startsWith(ISSUE_LINK)) {
              const issue = issues.get(href.slice(ISSUE_LINK.length));
              return issue ? <IssueKeyLink issue={issue} workspaceId={workspaceId} /> : <span>{children}</span>;
            }
            // Ink, as every link is (spec 2.4), so the underline is what says "link" (WCAG 1.4.1): drawn in text-3,
            // which reads in both themes, and in ink on hover.
            return (
              <a href={href} target="_blank" rel="noreferrer noopener" className={LINK}>
                {children}
              </a>
            );
          },
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
