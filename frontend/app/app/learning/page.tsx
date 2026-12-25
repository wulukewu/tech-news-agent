'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueries, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, MoreHorizontal, Pause, Play, Plus, Target, Trash2 } from 'lucide-react';
import { Page, PageHeader, ROW_LIST, SectionTitle } from '@/components/layout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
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
import { useI18n } from '@/contexts/I18nContext';
import {
  createLearningGoal,
  getArticleRecommendations,
  getLearningGoals,
  getLearningProgress,
  deleteLearningGoal,
  updateLearningGoalStatus,
  type LearningGoal,
  type LearningProgress,
} from '@/lib/api/learning-path';
import { GoalMeta } from './GoalMeta';
import { stageLabel } from './stageLabel';

type GoalState = 'active' | 'paused' | 'completed';
const STATE_ORDER: GoalState[] = ['active', 'paused', 'completed'];

/** A goal whose skill or title already appears in the typed text. */
function findDuplicate(text: string, goals: LearningGoal[]): LearningGoal | undefined {
  const input = text.trim().toLowerCase();
  return goals.find((goal) => {
    const skill = goal.target_skill.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return (
      input === goal.title.toLowerCase() ||
      new RegExp(`(^|[^a-z0-9])${skill}([^a-z0-9]|$)`).test(input)
    );
  });
}

interface GoalActions {
  goal: LearningGoal;
  state: GoalState;
  busy: boolean;
  onToggle: () => void;
  onDelete: () => void;
}

function GoalMenu({ goal, state, busy, onToggle, onDelete }: GoalActions) {
  const { t } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-11 w-11 shrink-0 text-muted-foreground"
          aria-label={t('learning.more-actions', { title: goal.title })}
        >
          <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {state !== 'completed' && (
          <DropdownMenuItem className="min-h-11" disabled={busy} onSelect={onToggle}>
            {state === 'paused' ? (
              <Play className="mr-2 h-4 w-4" aria-hidden="true" />
            ) : (
              <Pause className="mr-2 h-4 w-4" aria-hidden="true" />
            )}
            {state === 'paused' ? t('learning.resume') : t('learning.pause')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          className="min-h-11 text-destructive focus:text-destructive"
          onSelect={onDelete}
        >
          <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
          {t('learning.delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The goal to pick up again, with the next article ready to open */
function FocusGoal({ progress, ...actions }: GoalActions & { progress?: LearningProgress }) {
  const { goal } = actions;
  const { t } = useI18n();
  const stage = progress?.current_stage ?? 1;
  const stageName = progress?.stages.find((item) => item.order === stage)?.name;
  const { data, isLoading } = useQuery({
    queryKey: ['recommendations', goal.id, stage],
    queryFn: () => getArticleRecommendations(goal.id, stage),
    enabled: !!progress,
  });
  const next = data?.articles.find((article) => !article.is_completed);
  const counts = progress?.stages[0];

  return (
    <Card className="overflow-hidden rounded-3xl">
      <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="p-5 sm:p-7">
          <div className="flex items-start justify-between gap-2">
            <h2 className="break-words text-2xl font-extrabold leading-tight sm:text-3xl">
              {goal.title}
            </h2>
            <GoalMenu {...actions} />
          </div>
          {goal.description && (
            <p className="mt-2 max-w-[55ch] text-sm text-muted-foreground">{goal.description}</p>
          )}
          <div className="mt-4">
            <GoalMeta goal={goal} />
          </div>
          <div className="mt-6 max-w-md">
            <p className="mb-2 flex justify-between gap-3 text-sm">
              <span>
                {stageName && stageLabel(t, stageName)}
                {counts && (
                  <span className="ml-3 text-muted-foreground">
                    {t('learning.read-count', {
                      done: counts.articles_completed,
                      total: counts.articles_total,
                    })}
                  </span>
                )}
              </span>
              <span className="font-semibold tabular-nums">
                {progress?.overall_completion ?? 0}%
              </span>
            </p>
            <Progress
              value={progress?.overall_completion ?? 0}
              className="h-2"
              aria-label={t('learning.overall-progress')}
            />
          </div>
        </div>
        <div className="flex flex-col justify-between gap-5 border-t bg-muted/40 p-5 sm:p-7 lg:border-l lg:border-t-0">
          <div>
            <h3 className="text-sm text-muted-foreground">{t('learning.next-article')}</h3>
            {isLoading || !progress ? (
              <Skeleton className="mt-2 h-12" />
            ) : next ? (
              <a
                href={next.url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 block break-words text-lg font-bold leading-snug hover:text-primary hover:underline"
              >
                {next.title}
                <ExternalLink className="ml-1.5 inline h-4 w-4" aria-hidden="true" />
              </a>
            ) : (
              <p className="mt-1 text-sm">
                {data?.articles.length ? t('learning.all-read') : t('learning.no-recommendations')}
              </p>
            )}
          </div>
          <Button className="h-11 self-start" asChild>
            <Link href={`/app/learning/${goal.id}`}>{t('learning.continue')}</Link>
          </Button>
        </div>
      </div>
    </Card>
  );
}

function GoalRow({ progress, ...actions }: GoalActions & { progress?: LearningProgress }) {
  const { goal, state } = actions;
  const { t } = useI18n();
  const percent = progress?.overall_completion;

  return (
    <li className="relative flex items-center gap-2 py-3 pl-4 pr-2 transition-colors hover:bg-muted/40 sm:pl-5">
      <div className="grid min-w-0 flex-1 items-center gap-x-6 gap-y-1 lg:grid-cols-[minmax(0,1fr)_14rem]">
        <div className="min-w-0">
          <h3 className="break-words font-semibold">
            <Link
              href={`/app/learning/${goal.id}`}
              className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
            >
              {goal.title}
            </Link>
          </h3>
          {goal.description && (
            <p className="line-clamp-1 text-sm text-muted-foreground">{goal.description}</p>
          )}
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          {state === 'active' ? (
            percent !== undefined && (
              <>
                <Progress value={percent} className="h-1.5 max-w-40 flex-1" aria-hidden="true" />
                <span className="tabular-nums">{t('learning.completed-percent', { percent })}</span>
              </>
            )
          ) : (
            <span className={state === 'completed' ? 'font-medium text-success' : ''}>
              {t(`status.${state}`)}
            </span>
          )}
        </div>
      </div>
      <div className="relative z-10">
        <GoalMenu {...actions} />
      </div>
    </li>
  );
}

export default function LearningPathPage() {
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [goalText, setGoalText] = useState('');
  const [duplicate, setDuplicate] = useState<LearningGoal | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LearningGoal | null>(null);
  const router = useRouter();
  const queryClient = useQueryClient();
  const { t } = useI18n();

  const {
    data: goals = [],
    isLoading,
    isError,
  } = useQuery({ queryKey: ['learningGoals'], queryFn: getLearningGoals });

  const progressQueries = useQueries({
    queries: goals.map((goal) => ({
      queryKey: ['learningProgress', goal.id],
      queryFn: () => getLearningProgress(goal.id),
      staleTime: 30_000,
    })),
  });

  const create = useMutation({
    mutationFn: createLearningGoal,
    onSuccess: (data) => {
      if (!data.success) return;
      queryClient.invalidateQueries({ queryKey: ['learningGoals'] });
      setGoalText('');
      setShowCreateForm(false);
      router.push(`/app/learning/${data.goal_id}`);
    },
  });

  const change = useMutation({
    mutationFn: async ({ goal, action }: { goal: LearningGoal; action: 'delete' | 'toggle' }) => {
      if (action === 'delete') await deleteLearningGoal(goal.id);
      else await updateLearningGoalStatus(goal.id, goal.status === 'paused' ? 'active' : 'paused');
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['learningGoals'] }),
  });

  const items = goals
    .map((goal, index) => {
      const progress = progressQueries[index]?.data;
      const state: GoalState =
        goal.status === 'completed' || (progress?.overall_completion ?? 0) >= 100
          ? 'completed'
          : goal.status === 'paused'
            ? 'paused'
            : 'active';
      return { goal, progress, state };
    })
    .sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state));

  // Pick up the active goal that is furthest along.
  const focus = items
    .filter((item) => item.state === 'active')
    .sort(
      (a, b) => (b.progress?.overall_completion ?? 0) - (a.progress?.overall_completion ?? 0)
    )[0];
  const rest = items.filter((item) => item !== focus);
  const actions = ({ goal, state }: (typeof items)[number]) => ({
    goal,
    state,
    busy: change.isPending,
    onToggle: () => change.mutate({ goal, action: 'toggle' }),
    onDelete: () => setDeleteTarget(goal),
  });

  const submit = (force: boolean) => {
    if (!goalText.trim()) return;
    const unfinished = items.filter((item) => item.state === 'active').map((item) => item.goal);
    const existing = force ? undefined : findDuplicate(goalText, unfinished);
    setDuplicate(existing ?? null);
    if (!existing) create.mutate({ goal_text: goalText });
  };

  return (
    <Page>
      <PageHeader
        title={t('learning.title')}
        description={t('learning.subtitle')}
        actions={
          <Button
            variant={focus ? 'outline' : 'default'}
            className="h-11"
            aria-expanded={showCreateForm}
            onClick={() => setShowCreateForm((v) => !v)}
          >
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
            {t('learning.add-goal')}
          </Button>
        }
      />

      {showCreateForm && (
        <Card className="border-primary/20">
          <CardHeader>
            <CardTitle className="text-base">{t('learning.create-goal-title')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Textarea
              aria-label={t('learning.create-goal-title')}
              placeholder={t('learning.create-goal-placeholder')}
              value={goalText}
              onChange={(e) => {
                setGoalText(e.target.value);
                setDuplicate(null);
              }}
              rows={2}
              className="resize-none"
            />
            {duplicate && (
              <div role="alert" className="rounded-lg border border-warning/50 p-3 space-y-2">
                <p className="text-sm">
                  {t('learning.duplicate-warning', { title: duplicate.title })}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" className="h-11" asChild>
                    <Link href={`/app/learning/${duplicate.id}`}>
                      {t('learning.open-existing')}
                    </Link>
                  </Button>
                  <Button variant="ghost" className="h-11" onClick={() => submit(true)}>
                    {t('learning.create-anyway')}
                  </Button>
                </div>
              </div>
            )}
            {(create.isError || create.data?.success === false) && (
              <p role="alert" className="text-sm text-destructive">
                {create.data?.success === false
                  ? create.data.message
                  : t('learning.goal-create-failed')}
              </p>
            )}
            <div className="flex gap-2">
              <Button
                className="h-11"
                onClick={() => submit(false)}
                disabled={create.isPending || !goalText.trim()}
              >
                {create.isPending ? t('learning.creating') : t('learning.create-goal-submit')}
              </Button>
              <Button variant="ghost" className="h-11" onClick={() => setShowCreateForm(false)}>
                {t('buttons.cancel')}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {change.isError && (
        <p role="alert" className="text-sm text-destructive">
          {t('learning.update-failed')}
        </p>
      )}

      {isLoading || progressQueries.some((query) => query.isLoading) ? (
        <div className="space-y-6">
          <Skeleton className="h-64 rounded-3xl" />
          <Skeleton className="h-40 rounded-xl" />
        </div>
      ) : isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t('learning.load-failed')}
        </p>
      ) : items.length > 0 ? (
        <div className="space-y-8">
          {focus && <FocusGoal {...actions(focus)} progress={focus.progress} />}
          {rest.length > 0 && (
            <section>
              {focus && <SectionTitle>{t('learning.other-goals')}</SectionTitle>}
              <ul className={ROW_LIST}>
                {rest.map((item) => (
                  <GoalRow key={item.goal.id} {...actions(item)} progress={item.progress} />
                ))}
              </ul>
            </section>
          )}
        </div>
      ) : (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Target className="h-12 w-12 text-muted-foreground mb-4" aria-hidden="true" />
            <h2 className="font-semibold mb-1">{t('learning.empty-title')}</h2>
            <p className="text-sm text-muted-foreground text-center">{t('learning.empty-desc')}</p>
          </CardContent>
        </Card>
      )}

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('learning.delete-title', { title: deleteTarget?.title ?? '' })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t('learning.delete-desc')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('buttons.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleteTarget) change.mutate({ goal: deleteTarget, action: 'delete' });
              }}
            >
              {t('learning.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  );
}
