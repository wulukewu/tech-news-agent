'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useUser } from '@/contexts/UserContext';
import { useI18n } from '@/contexts/I18nContext';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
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

  return (
    <div className="container mx-auto px-4 py-8 max-w-5xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <h1 className="text-2xl font-bold">{t('knowledge-graph.title')}</h1>
          <p className="text-sm text-muted-foreground mt-1">{t('knowledge-graph.subtitle')}</p>
        </div>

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
      </div>

      {deleteMutation.isError && (
        <p role="alert" className="text-sm text-destructive mb-3">
          {t('knowledge-graph.update-failed')}
        </p>
      )}

      {/* Domain Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-xl" />
          ))}
        </div>
      ) : domains.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <Network className="h-10 w-10 text-muted-foreground/40 mb-3" />
          <p className="text-muted-foreground">{t('knowledge-graph.domains-empty')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {domains.map((domain) => (
            <DomainCard
              key={domain.id}
              domain={domain}
              onDelete={() => setDeleteTarget(domain)}
              t={t}
            />
          ))}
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
    </div>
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
  const started = domain.user_progress_pct > 0;
  const completed = domain.user_progress_pct >= 100;

  return (
    <Card className="relative hover:shadow-md hover:border-primary/40 transition-all">
      <Link href={`/app/knowledge-graph/${domain.name}`} className="block p-4 space-y-3">
        <div className={domain.is_builtin ? '' : 'pr-10'}>
          <h2 className="font-semibold break-words">{domain.display_name}</h2>
          <p className="text-xs text-muted-foreground mt-1">
            {domain.node_count > 0 &&
              t('knowledge-graph.nodes-count', { count: domain.node_count })}
            {!domain.is_builtin && ` · ${t('knowledge-graph.custom')}`}
          </p>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">
              {completed
                ? t('knowledge-graph.completed')
                : started
                  ? t('knowledge-graph.continue-learning')
                  : t('knowledge-graph.start-learning')}
            </span>
            <span className="font-semibold tabular-nums">
              {Math.round(domain.user_progress_pct)}%
            </span>
          </div>
          <Progress value={domain.user_progress_pct} className="h-1.5" />
        </div>
      </Link>
      {!domain.is_builtin && (
        <Button
          variant="ghost"
          size="icon"
          className="absolute right-1 top-1 h-11 w-11 text-muted-foreground hover:text-destructive"
          onClick={onDelete}
          aria-label={t('knowledge-graph.delete-domain-label', { name: domain.display_name })}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      )}
    </Card>
  );
}
