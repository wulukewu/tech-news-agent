'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { useUser } from '@/contexts/UserContext';
import { useI18n } from '@/contexts/I18nContext';
import { Page } from '@/components/layout';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { GraphVisualization } from '@/components/knowledge-graph/GraphVisualization';
import {
  getDomainGraph,
  getDomainProgress,
  getRecommendations,
  updateNodeStatus,
  rebuildDomain,
  type KnowledgeNode,
} from '@/lib/api/knowledge-graph';
import { tr } from '@/lib/i18n-utils';
import { NodeDetail } from './NodeDetail';

export default function DomainGraphPage() {
  const params = useParams();
  const { user } = useUser();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const domainName = params.domain as string;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 1024);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  const enabled = !!user && !!domainName;
  const graphQuery = useQuery({
    queryKey: ['knowledge-graph', 'graph', domainName],
    queryFn: () => getDomainGraph(domainName),
    enabled,
  });
  const { data: progress } = useQuery({
    queryKey: ['knowledge-graph', 'progress', domainName],
    queryFn: () => getDomainProgress(domainName),
    enabled,
  });
  const { data: recommendations } = useQuery({
    queryKey: ['knowledge-graph', 'recommendations', domainName],
    queryFn: () => getRecommendations(domainName),
    enabled,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['knowledge-graph'] });
  const rebuild = useMutation({
    mutationFn: () => rebuildDomain(domainName),
    onSuccess: refresh,
  });
  const update = useMutation({
    mutationFn: ({ nodeId, status }: { nodeId: string; status: KnowledgeNode['status'] }) =>
      updateNodeStatus(nodeId, status),
    // Unlocking depends on prerequisites, so reload instead of patching the cache.
    onSuccess: refresh,
  });

  if (!user) return null;

  const graph = graphQuery.data;
  const nodes = graph?.nodes ?? [];
  const selected = nodes.find((node) => node.id === selectedId);
  const missing = selected
    ? (graph?.edges ?? [])
        .filter((edge) => edge.type === 'prerequisite' && edge.target === selected.id)
        .map((edge) => nodes.find((node) => node.id === edge.source))
        .flatMap((node) => (node && node.status !== 'completed' ? node.display_name : []))
    : [];

  const select = (id: string | null) => {
    update.reset();
    setSelectedId(id);
  };

  const detail = selected && (
    <NodeDetail
      node={selected}
      missingPrerequisites={missing}
      pendingStatus={update.isPending ? update.variables.status : null}
      failed={update.isError}
      onStatusChange={(status) => update.mutate({ nodeId: selected.id, status })}
    />
  );

  return (
    <Page className="space-y-4">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="icon" className="-ml-3 h-11 w-11 shrink-0" asChild>
          <Link href="/app/knowledge-graph" aria-label={t('knowledge-graph.back')}>
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold leading-tight break-words">
            {graph?.domain.display_name ?? t('knowledge-graph.title')}
          </h1>
          {progress && progress.total_nodes > 0 && (
            <p className="text-xs text-muted-foreground">
              {t('knowledge-graph.progress-summary', {
                done: progress.completed_nodes,
                total: progress.total_nodes,
                active: progress.in_progress_nodes,
              })}
            </p>
          )}
        </div>
        <div className="ml-auto flex flex-wrap justify-end gap-1">
          {progress?.badges.map((badge) => (
            <Badge key={badge} variant="secondary">
              {tr(t, `knowledge-graph.badge-${badge}`)}
            </Badge>
          ))}
        </div>
      </div>

      {progress && progress.total_nodes > 0 && (
        <Progress
          value={progress.progress_pct}
          className="h-2"
          aria-label={t('knowledge-graph.overall-progress')}
        />
      )}

      {graphQuery.isLoading || rebuild.isPending ? (
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">{t('knowledge-graph.loading-time-hint')}</p>
        </div>
      ) : graphQuery.isError ? (
        <div role="alert" className="flex flex-col items-center gap-3 py-16 text-center">
          <p className="text-sm">{t('knowledge-graph.load-failed')}</p>
          <Button variant="outline" className="h-11" onClick={() => graphQuery.refetch()}>
            {t('knowledge-graph.retry')}
          </Button>
        </div>
      ) : nodes.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <p className="text-sm" role={rebuild.isError ? 'alert' : undefined}>
            {rebuild.isError
              ? t('knowledge-graph.generate-failed')
              : t('knowledge-graph.no-nodes-yet')}
          </p>
          <Button className="h-11" onClick={() => rebuild.mutate()}>
            {t('knowledge-graph.generate-btn')}
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div>
            <div className="h-[60dvh] min-h-[360px] lg:h-[70dvh] rounded-xl border bg-muted/20 overflow-hidden">
              <GraphVisualization
                nodes={nodes}
                edges={graph?.edges ?? []}
                selectedId={selectedId}
                onNodeClick={(node) => select(node.id)}
              />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{t('knowledge-graph.legend')}</p>
          </div>

          <aside className="space-y-3 lg:max-h-[70dvh] lg:overflow-y-auto">
            {selected && !isMobile ? (
              <div className="rounded-xl border bg-card p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-semibold">{selected.display_name}</h2>
                  <Button variant="ghost" className="h-11" onClick={() => select(null)}>
                    {t('knowledge-graph.close')}
                  </Button>
                </div>
                {detail}
              </div>
            ) : (
              <>
                <h2 className="font-semibold">{t('knowledge-graph.next-steps')}</h2>
                {recommendations?.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t('knowledge-graph.no-recommendations')}
                  </p>
                ) : (
                  recommendations?.map(({ node }) => (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => select(node.id)}
                      className="w-full min-h-11 rounded-lg border bg-card px-3 py-2 text-left hover:border-primary/50"
                    >
                      <span className="block text-sm font-medium">{node.display_name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {node.status === 'in_progress'
                          ? t('knowledge-graph.reason-in-progress')
                          : t('knowledge-graph.reason-ready')}{' '}
                        · {t('knowledge-graph.estimated-hours', { hours: node.estimated_hours })}
                      </span>
                    </button>
                  ))
                )}
              </>
            )}
          </aside>
        </div>
      )}

      <Dialog open={!!selected && isMobile} onOpenChange={(open) => !open && select(null)}>
        <DialogContent className="lg:hidden max-h-[85dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{selected?.display_name}</DialogTitle>
          </DialogHeader>
          {detail}
        </DialogContent>
      </Dialog>
    </Page>
  );
}
