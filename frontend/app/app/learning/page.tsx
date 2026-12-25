'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueries, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Pause, Play, Plus, Target, Trash2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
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
  getLearningGoals,
  getLearningProgress,
  deleteLearningGoal,
  updateLearningGoalStatus,
  type LearningGoal,
} from '@/lib/api/learning-path';
import { GoalMeta } from './GoalMeta';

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

function GoalCard({
  goal,
  state,
  progress,
  busy,
  onToggle,
  onDelete,
}: {
  goal: LearningGoal;
  state: GoalState;
  progress?: number;
  busy: boolean;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();

  return (
    <Card className={state === 'active' ? '' : 'bg-muted/40'}>
      <CardContent className="p-4 space-y-3">
        <Link href={`/app/learning/${goal.id}`} className="block space-y-2 hover:opacity-80">
          <div className="flex items-start justify-between gap-2">
            <h2 className="font-semibold break-words min-w-0">{goal.title}</h2>
            <Badge variant={state === 'active' ? 'default' : 'secondary'} className="shrink-0">
              {t(`status.${state}`)}
            </Badge>
          </div>
          {goal.description && (
            <p className="text-sm text-muted-foreground line-clamp-2">{goal.description}</p>
          )}
          <GoalMeta goal={goal} />
          {progress !== undefined && (
            <div className="flex items-center gap-2">
              <Progress value={progress} className="h-1.5 flex-1" />
              <span className="text-xs text-muted-foreground shrink-0">
                {t('learning.completed-percent', { percent: progress })}
              </span>
            </div>
          )}
        </Link>
        <div className="flex flex-wrap gap-2">
          {state !== 'completed' && (
            <Button variant="outline" className="h-11" disabled={busy} onClick={onToggle}>
              {state === 'paused' ? (
                <Play className="h-4 w-4 mr-2" aria-hidden="true" />
              ) : (
                <Pause className="h-4 w-4 mr-2" aria-hidden="true" />
              )}
              {state === 'paused' ? t('learning.resume') : t('learning.pause')}
            </Button>
          )}
          <Button
            variant="ghost"
            className="h-11 text-muted-foreground hover:text-destructive"
            onClick={onDelete}
          >
            <Trash2 className="h-4 w-4 mr-2" aria-hidden="true" />
            {t('learning.delete')}
          </Button>
        </div>
      </CardContent>
    </Card>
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
      const progress = progressQueries[index]?.data?.overall_completion;
      const state: GoalState =
        goal.status === 'completed' || (progress ?? 0) >= 100
          ? 'completed'
          : goal.status === 'paused'
            ? 'paused'
            : 'active';
      return { goal, progress, state };
    })
    .sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state));

  const submit = (force: boolean) => {
    if (!goalText.trim()) return;
    const unfinished = items.filter((item) => item.state === 'active').map((item) => item.goal);
    const existing = force ? undefined : findDuplicate(goalText, unfinished);
    setDuplicate(existing ?? null);
    if (!existing) create.mutate({ goal_text: goalText });
  };

  return (
    <div className="container mx-auto px-4 py-6 max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t('learning.title')}</h1>
          <p className="text-muted-foreground text-sm mt-1">{t('learning.subtitle')}</p>
        </div>
        <Button className="h-11" onClick={() => setShowCreateForm((v) => !v)}>
          <Plus className="h-4 w-4 mr-2" aria-hidden="true" />
          {t('learning.add-goal')}
        </Button>
      </div>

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
              <div role="alert" className="rounded-lg border border-amber-500/50 p-3 space-y-2">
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

      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-32 rounded-lg" />
          ))}
        </div>
      ) : isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t('learning.load-failed')}
        </p>
      ) : items.length > 0 ? (
        <div className="space-y-3">
          {items.map(({ goal, progress, state }) => (
            <GoalCard
              key={goal.id}
              goal={goal}
              state={state}
              progress={progress}
              busy={change.isPending}
              onToggle={() => change.mutate({ goal, action: 'toggle' })}
              onDelete={() => setDeleteTarget(goal)}
            />
          ))}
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
    </div>
  );
}
