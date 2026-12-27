'use client';

import { useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ExternalLink, Loader2 } from 'lucide-react';
import { useI18n } from '@/contexts/I18nContext';
import { getNodeArticles, type KnowledgeNode } from '@/lib/api/knowledge-graph';

const STATUSES: KnowledgeNode['status'][] = ['not_started', 'in_progress', 'completed'];

function RelatedArticles({ nodeId }: { nodeId: string }) {
  const { t } = useI18n();
  const { data: articles = [], isLoading } = useQuery({
    queryKey: ['knowledge-graph', 'node-articles', nodeId],
    queryFn: () => getNodeArticles(nodeId),
  });

  if (isLoading) return <div className="h-4 w-24 bg-muted animate-pulse rounded" />;

  return (
    <div>
      <p className="text-sm font-medium mb-1">{t('knowledge-graph.related-articles')}</p>
      {articles.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('knowledge-graph.no-related-articles')}</p>
      ) : (
        <ul>
          {articles.map((a) => (
            <li key={a.id}>
              <a
                href={a.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-11 items-center gap-2 py-1 text-sm rounded-md hover:bg-muted"
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="line-clamp-2 flex-1 break-words">{a.title}</span>
                {a.reading_status?.toLowerCase() === 'read' && (
                  <Badge variant="outline" className="shrink-0">
                    {t('knowledge-graph.article-read-badge')}
                  </Badge>
                )}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function NodeDetail({
  node,
  missingPrerequisites,
  pendingStatus,
  failed,
  onStatusChange,
}: {
  node: KnowledgeNode;
  missingPrerequisites: string[];
  pendingStatus: KnowledgeNode['status'] | null;
  failed: boolean;
  onStatusChange: (status: KnowledgeNode['status']) => void;
}) {
  const { t, locale } = useI18n();
  const statusLabel = (status: KnowledgeNode['status']) =>
    t(`knowledge-graph.${status.replace('_', '-') as 'not-started'}`);

  return (
    <div className="space-y-4">
      {node.description && <p className="text-sm text-muted-foreground">{node.description}</p>}
      <p className="text-xs text-muted-foreground">
        {t('knowledge-graph.difficulty', { level: node.difficulty })} ·{' '}
        {t('knowledge-graph.estimated-hours', { hours: node.estimated_hours })}
      </p>

      {node.tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {node.tags.map((tag) => (
            <Badge key={tag} variant="outline" className="text-xs">
              {tag}
            </Badge>
          ))}
        </div>
      )}

      {node.is_unlocked || node.status !== 'not_started' ? (
        <div>
          <p className="text-sm font-medium mb-2">{t('knowledge-graph.update-status')}</p>
          <div className="grid grid-cols-3 gap-2">
            {STATUSES.map((status) => (
              <Button
                key={status}
                variant={node.status === status ? 'default' : 'outline'}
                className="h-11 px-2"
                aria-pressed={node.status === status}
                disabled={pendingStatus !== null}
                onClick={() => onStatusChange(status)}
              >
                {pendingStatus === status && <Loader2 className="h-3 w-3 animate-spin mr-1" />}
                {statusLabel(status)}
              </Button>
            ))}
          </div>
          {failed && (
            <p role="alert" className="text-sm text-destructive mt-2">
              {t('knowledge-graph.update-failed')}
            </p>
          )}
        </div>
      ) : (
        <p className="text-sm bg-muted rounded-lg p-3">
          {t('knowledge-graph.locked-hint', {
            topics: missingPrerequisites.join(locale === 'zh-TW' ? '、' : ', '),
          })}
        </p>
      )}

      <RelatedArticles nodeId={node.id} />
    </div>
  );
}
