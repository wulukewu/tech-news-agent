'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useUser } from '@/contexts/UserContext';
import { useI18n } from '@/contexts/I18nContext';
import { Page, PageHeader, SectionTitle } from '@/components/layout';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { cn } from '@/lib/utils';
import { Label } from '@/components/ui/label';
import { Plus, Loader2, Network, Trash2 } from 'lucide-react';
import {
  getDomains,
  createDomain,
  deleteDomain,
  type TechnicalDomain,
} from '@/lib/api/knowledge-graph';
import type { TranslationFunction } from '@/types/i18n';

export default function KnowledgeGraphPage() {
  const { user } = useUser();
  const { t } = useI18n();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<TechnicalDomain | null>(null);

  // The domain is identified and named by this slug.
  const autoSlug = newName
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const { data: domains = [], isLoading } = useQuery({
    queryKey: ['knowledge-graph', 'domains'],
    queryFn: getDomains,
    enabled: !!user,
  });

  const createMutation = useMutation({
    mutationFn: createDomain,
    onSuccess: (domain) => {
      queryClient.invalidateQueries({ queryKey: ['knowledge-graph', 'domains'] });
      setDialogOpen(false);
      setNewName('');
      router.push(`/app/knowledge-graph/${domain.name}`);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteDomain,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['knowledge-graph', 'domains'] }),
  });

  const handleCreate = () => {
    if (!autoSlug) return;
    createMutation.mutate({ name: autoSlug, display_name: newName });
  };

  if (!user) return null;

  const started = domains
    .filter((domain) => domain.user_progress_pct > 0)
    .sort((a, b) => b.user_progress_pct - a.user_progress_pct);
  // Domains without topics yet take a minute to open, so they go last.
  const others = domains
    .filter((domain) => domain.user_progress_pct <= 0)
    .sort((a, b) => Number(b.node_count > 0) - Number(a.node_count > 0));

  const grid = (items: TechnicalDomain[]) => (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {items.map((domain) => (
        <DomainCard
          key={domain.id}
          domain={domain}
          onDelete={() => setDeleteTarget(domain)}
          t={t}
        />
      ))}
    </div>
  );

  return (
    <Page>
      <PageHeader
        title={t('knowledge-graph.title')}
        description={t('knowledge-graph.subtitle')}
        actions={
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild>
              <Button className="h-11">
                <Plus className="h-4 w-4 mr-1.5" />
                {t('knowledge-graph.new-domain')}
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>{t('knowledge-graph.create-domain-title')}</DialogTitle>
                <DialogDescription>{t('knowledge-graph.create-domain-subtitle')}</DialogDescription>
              </DialogHeader>
              <div className="space-y-4 pt-1 pb-2">
                <div className="space-y-1.5">
                  <Label htmlFor="domain-name">{t('knowledge-graph.display-name-label')}</Label>
                  <Input
                    id="domain-name"
                    placeholder={t('knowledge-graph.display-name-placeholder')}
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                  {newName && !autoSlug && (
                    <p role="alert" className="text-xs text-destructive">
                      {t('knowledge-graph.name-needs-latin')}
                    </p>
                  )}
                </div>
                {createMutation.isError && (
                  <p role="alert" className="text-sm text-destructive">
                    {t('knowledge-graph.generate-failed')}
                  </p>
                )}
                <Button
                  className="w-full h-11"
                  onClick={handleCreate}
                  disabled={createMutation.isPending || !autoSlug}
                >
                  {createMutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      {t('knowledge-graph.creating-btn')}
                    </>
                  ) : (
                    t('knowledge-graph.create-btn')
                  )}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        }
      />

      {deleteMutation.isError && (
        <p role="alert" className="text-sm text-destructive">
          {t('knowledge-graph.update-failed')}
        </p>
      )}

      {isLoading ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-[7.5rem] rounded-xl" />
          ))}
        </div>
      ) : domains.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <Network className="h-10 w-10 text-muted-foreground/40 mb-3" />
          <p className="text-muted-foreground">{t('knowledge-graph.domains-empty')}</p>
        </div>
      ) : (
        <div className="space-y-8">
          {started.length > 0 && (
            <section>
              <SectionTitle>{t('knowledge-graph.in-progress-title')}</SectionTitle>
              {grid(started)}
            </section>
          )}
          {others.length > 0 && (
            <section>
              {started.length > 0 && (
                <SectionTitle>{t('knowledge-graph.all-domains')}</SectionTitle>
              )}
              {grid(others)}
            </section>
          )}
        </div>
      )}

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('knowledge-graph.delete-domain-title', {
                name: deleteTarget?.display_name ?? '',
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('knowledge-graph.delete-domain-desc')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('knowledge-graph.cancel-btn')}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (deleteTarget) deleteMutation.mutate(deleteTarget.name);
                setDeleteTarget(null);
              }}
            >
              {t('knowledge-graph.delete-btn')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  );
}

function DomainCard({
  domain,
  onDelete,
  t,
}: {
  domain: TechnicalDomain;
  onDelete: () => void;
  t: TranslationFunction;
}) {
  const total = domain.node_count;
  const done = Math.round((domain.user_progress_pct / 100) * total);

  return (
    <Card className="surface-interactive relative">
      <Link
        href={`/app/knowledge-graph/${domain.name}`}
        className="flex h-full min-h-[7.5rem] flex-col rounded-xl p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <h3 className={cn('break-words font-bold sm:text-lg', !domain.is_builtin && 'pr-10')}>
          {domain.display_name}
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {total === 0
            ? t('knowledge-graph.not-generated')
            : done > 0
              ? t('knowledge-graph.nodes-done', { done, total })
              : t('knowledge-graph.nodes-count', { count: total })}
          {!domain.is_builtin && ` · ${t('knowledge-graph.custom')}`}
        </p>
        {/* One dot per topic, lit once it is completed */}
        <span className="mt-auto flex flex-wrap gap-1 pt-4" aria-hidden="true">
          {Array.from({ length: total }, (_, i) => (
            <span
              key={i}
              className={cn(
                'h-[7px] w-[7px] rounded-full',
                i < done ? 'bg-primary' : 'border border-signal/60 bg-signal/15'
              )}
            />
          ))}
        </span>
      </Link>
      {!domain.is_builtin && (
        <Button
          variant="ghost"
          size="icon"
          className="absolute right-1 top-1 h-11 w-11 text-muted-foreground hover:text-destructive"
          onClick={onDelete}
          aria-label={t('knowledge-graph.delete-domain-label', { name: domain.display_name })}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </Card>
  );
}
