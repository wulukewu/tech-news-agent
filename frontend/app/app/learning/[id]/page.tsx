'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { CheckCircle, Pause, Play } from 'lucide-react';
import { Page, PageHeader, ROW_LIST, SectionTitle } from '@/components/layout';
import { useI18n } from '@/contexts/I18nContext';
import {
  getLearningGoalDetails,
  getLearningProgress,
  getArticleRecommendations,
  markArticleComplete,
  updateLearningGoalStatus,
} from '@/lib/api/learning-path';
import { cn } from '@/lib/utils';
import { GoalMeta } from '../GoalMeta';
import { stageLabel } from '../stageLabel';

export default function LearningGoalDetailPage() {
  const params = useParams();
  const goalId = params.id as string;
  const [pickedStage, setPickedStage] = useState<number | null>(null);
  const queryClient = useQueryClient();
  const { t } = useI18n();

  const { data: goalDetails, isLoading } = useQuery({
    queryKey: ['learningGoal', goalId],
    queryFn: () => getLearningGoalDetails(goalId),
  });

  const { data: progress, isFetched: progressSettled } = useQuery({
    queryKey: ['learningProgress', goalId],
    queryFn: () => getLearningProgress(goalId),
  });

  const selectedStage = pickedStage ?? progress?.current_stage ?? 1;
  const { data: recommendations, isLoading: recLoading } = useQuery({
    queryKey: ['recommendations', goalId, selectedStage],
    queryFn: () => getArticleRecommendations(goalId, selectedStage),
    enabled: pickedStage !== null || progressSettled,
  });

  const completeArticleMutation = useMutation({
    mutationFn: ({ articleId, stageOrder }: { articleId: string; stageOrder: number }) =>
      markArticleComplete(goalId, articleId, {
        time_spent_minutes: 0,
        notes: '',
        stage_order: stageOrder,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['learningProgress', goalId] });
      // Use prefix match to invalidate all stages
      queryClient.invalidateQueries({ queryKey: ['recommendations', goalId], exact: false });
    },
  });

  const statusMutation = useMutation({
    mutationFn: (next: 'active' | 'paused') => updateLearningGoalStatus(goalId, next),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['learningGoal', goalId] });
      queryClient.invalidateQueries({ queryKey: ['learningGoals'] });
    },
  });

  if (isLoading) {
    return (
      <Page>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-16" />
        <Skeleton className="h-64 rounded-xl" />
      </Page>
    );
  }

  if (!goalDetails) {
    return (
      <Page>
        <PageHeader
          back={{ href: '/app/learning', label: t('learning.back') }}
          title={t('learning.goal-not-found')}
        />
      </Page>
    );
  }

  const goal = goalDetails.goal;
  const stages = goalDetails.learning_path?.stages ?? [];
  const current = stages.find((stage) => stage.order === selectedStage);
  // The API reports the same article counts for every stage, so show them once.
  const counts = progress?.stages[0];
  const paused = goal.status === 'paused';

  return (
    <Page>
      <PageHeader
        back={{ href: '/app/learning', label: t('learning.back') }}
        title={goal.title}
        description={goal.description}
        actions={
          (goal.status === 'active' || paused) && (
            <Button
              variant="outline"
              className="h-11"
              disabled={statusMutation.isPending}
              onClick={() => statusMutation.mutate(paused ? 'active' : 'paused')}
            >
              {paused ? (
                <Play className="mr-2 h-4 w-4" aria-hidden="true" />
              ) : (
                <Pause className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {paused ? t('learning.resume') : t('learning.pause')}
            </Button>
          )
        }
      />

      <div className="flex flex-wrap items-center gap-x-10 gap-y-4 border-y py-4">
        {progress && (
          <div className="min-w-[14rem] flex-1">
            <p className="mb-2 flex justify-between gap-2 text-sm">
              <span className="text-muted-foreground">
                {counts
                  ? t('learning.read-count', {
                      done: counts.articles_completed,
                      total: counts.articles_total,
                    })
                  : t('learning.overall-progress')}
              </span>
              <span className="font-semibold tabular-nums">{progress.overall_completion}%</span>
            </p>
            <Progress
              value={progress.overall_completion}
              className="h-2"
              aria-label={t('learning.overall-progress')}
            />
          </div>
        )}
        <div className="space-y-1">
          <GoalMeta goal={goal} />
          {(goal.status === 'active' || paused) && (
            <p className="text-xs text-muted-foreground">
              {paused ? t('learning.paused-hint') : t('learning.active-hint')}
            </p>
          )}
        </div>
      </div>

      {(statusMutation.isError || completeArticleMutation.isError) && (
        <p role="alert" className="text-sm text-destructive">
          {t('learning.update-failed')}
        </p>
      )}

      {stages.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-16 text-center text-sm text-muted-foreground">
          {t('learning.path-generating')}
        </p>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[18rem_minmax(0,1fr)] lg:gap-10">
          <section aria-labelledby="stages-heading">
            <SectionTitle id="stages-heading">{t('learning.stages-title')}</SectionTitle>
            <ol>
              {stages.map((stage, index) => {
                const active = stage.order === selectedStage;
                return (
                  <li key={stage.order} className="relative pb-2 last:pb-0">
                    {index < stages.length - 1 && (
                      <span
                        className="absolute bottom-0 left-[1.6875rem] top-10 w-px bg-border"
                        aria-hidden="true"
                      />
                    )}
                    <button
                      type="button"
                      aria-pressed={active}
                      onClick={() => setPickedStage(stage.order)}
                      className={cn(
                        'relative flex w-full gap-3 rounded-xl p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        active ? 'bg-accent' : 'hover:bg-muted'
                      )}
                    >
                      <span
                        className={cn(
                          'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-sm font-bold tabular-nums',
                          active
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'bg-background text-muted-foreground'
                        )}
                        aria-hidden="true"
                      >
                        {index + 1}
                      </span>
                      <span className="min-w-0 pt-1">
                        <span className="block font-semibold">{stageLabel(t, stage.name)}</span>
                        {stage.description && (
                          <span className="mt-0.5 block text-sm text-muted-foreground">
                            {stage.description}
                          </span>
                        )}
                        {stage.skills?.length > 0 && (
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {stage.skills.join(' · ')}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>

          <section aria-labelledby="stage-articles-heading" className="min-w-0">
            <SectionTitle id="stage-articles-heading">
              {t('learning.stage-articles', { stage: current ? stageLabel(t, current.name) : '' })}
            </SectionTitle>
            {recLoading ? (
              <Skeleton className="h-64 rounded-xl" />
            ) : recommendations?.articles?.length ? (
              <ul className={ROW_LIST}>
                {recommendations.articles.map((article) => (
                  <li
                    key={article.id}
                    className="flex flex-col gap-x-6 gap-y-1 p-4 sm:flex-row sm:items-center sm:px-5"
                  >
                    <div className={cn('min-w-0 flex-1', article.is_completed && 'opacity-60')}>
                      <a
                        href={article.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="break-words font-semibold leading-snug hover:text-primary hover:underline"
                      >
                        {article.title}
                      </a>
                      <p className="mt-0.5 text-xs text-muted-foreground">{article.category}</p>
                    </div>
                    <Button
                      variant="ghost"
                      className={cn(
                        '-mx-3 h-11 shrink-0 self-start px-3 sm:mx-0 sm:self-auto',
                        article.is_completed && 'text-success'
                      )}
                      aria-pressed={!!article.is_completed}
                      onClick={() =>
                        completeArticleMutation.mutate({
                          articleId: article.id,
                          stageOrder: selectedStage,
                        })
                      }
                      disabled={completeArticleMutation.isPending}
                    >
                      <CheckCircle className="mr-2 h-4 w-4" aria-hidden="true" />
                      {article.is_completed ? t('learning.marked-read') : t('learning.mark-read')}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-xl border border-dashed px-4 py-16 text-center text-sm text-muted-foreground">
                {t('learning.no-recommendations')}
              </p>
            )}
          </section>
        </div>
      )}
    </Page>
  );
}
