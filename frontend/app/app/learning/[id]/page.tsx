'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { BookOpen, Target, CheckCircle, ChevronLeft, Lightbulb, Pause, Play } from 'lucide-react';
import { useI18n } from '@/contexts/I18nContext';
import {
  getLearningGoalDetails,
  getLearningProgress,
  getArticleRecommendations,
  markArticleComplete,
  updateLearningGoalStatus,
} from '@/lib/api/learning-path';
import { GoalMeta } from '../GoalMeta';

const stageColorMap: Record<string, string> = {
  foundation: 'bg-blue-500',
  intermediate: 'bg-amber-500',
  advanced: 'bg-red-500',
};

export default function LearningGoalDetailPage() {
  const params = useParams();
  const router = useRouter();
  const goalId = params.id as string;
  const [selectedStage, setSelectedStage] = useState(1);
  const [selectedTab, setSelectedTab] = useState('path');
  const queryClient = useQueryClient();
  const { t } = useI18n();

  const { data: goalDetails, isLoading } = useQuery({
    queryKey: ['learningGoal', goalId],
    queryFn: () => getLearningGoalDetails(goalId),
  });

  const { data: progress } = useQuery({
    queryKey: ['learningProgress', goalId],
    queryFn: () => getLearningProgress(goalId),
  });

  const { data: recommendations, isLoading: recLoading } = useQuery({
    queryKey: ['recommendations', goalId, selectedStage],
    queryFn: () => getArticleRecommendations(goalId, selectedStage),
    enabled: selectedTab === 'recommendations',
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

  const stageLabel = (name: string) => {
    const key = `learning.stage-${name}` as Parameters<typeof t>[0];
    const translated = t(key);
    return translated !== key ? translated : name;
  };

  if (isLoading) {
    return (
      <div className="container mx-auto px-4 py-8 max-w-4xl space-y-4">
        <Skeleton className="h-8 w-24 rounded-md" />
        <div className="space-y-2">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-4 w-96" />
          <Skeleton className="h-2 w-full mt-4" />
        </div>
        <div className="flex gap-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-9 w-24 rounded-md" />
          ))}
        </div>
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-32 rounded-lg" />
        ))}
      </div>
    );
  }

  if (!goalDetails) {
    return (
      <div className="container mx-auto px-4 py-8">
        <Button variant="ghost" onClick={() => router.push('/app/learning')} className="mb-4">
          <ChevronLeft className="h-4 w-4 mr-1" /> {t('learning.back')}
        </Button>
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Target className="h-12 w-12 text-muted-foreground mb-4" />
            <p className="text-muted-foreground">{t('learning.goal-not-found')}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const goal = goalDetails.goal;
  const learningPath = goalDetails.learning_path;
  const stages = learningPath?.stages ?? [];
  // The API reports the same article counts for every stage, so show them once.
  const counts = progress?.stages[0];

  return (
    <div className="container mx-auto px-4 py-8 max-w-4xl">
      <Button
        variant="ghost"
        onClick={() => router.push('/app/learning')}
        className="mb-4 -ml-2 h-11"
      >
        <ChevronLeft className="h-4 w-4 mr-1" /> {t('learning.back')}
      </Button>

      {/* Header */}
      <div className="mb-6 space-y-3">
        <h1 className="text-2xl font-bold break-words">{goal.title}</h1>
        {goal.description && <p className="text-muted-foreground text-sm">{goal.description}</p>}
        <GoalMeta goal={goal} />

        {progress && (
          <div>
            <div className="flex justify-between gap-2 text-sm mb-1">
              <span className="text-muted-foreground">
                {counts
                  ? t('learning.read-count', {
                      done: counts.articles_completed,
                      total: counts.articles_total,
                    })
                  : t('learning.overall-progress')}
              </span>
              <span className="font-medium">{progress.overall_completion}%</span>
            </div>
            <Progress value={progress.overall_completion} className="h-2" />
          </div>
        )}

        {(goal.status === 'active' || goal.status === 'paused') && (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              className="h-11"
              disabled={statusMutation.isPending}
              onClick={() => statusMutation.mutate(goal.status === 'paused' ? 'active' : 'paused')}
            >
              {goal.status === 'paused' ? (
                <Play className="h-4 w-4 mr-2" aria-hidden="true" />
              ) : (
                <Pause className="h-4 w-4 mr-2" aria-hidden="true" />
              )}
              {goal.status === 'paused' ? t('learning.resume') : t('learning.pause')}
            </Button>
            <p className="text-xs text-muted-foreground">
              {goal.status === 'paused' ? t('learning.paused-hint') : t('learning.active-hint')}
            </p>
          </div>
        )}
        {(statusMutation.isError || completeArticleMutation.isError) && (
          <p role="alert" className="text-sm text-destructive">
            {t('learning.update-failed')}
          </p>
        )}
      </div>

      <Tabs value={selectedTab} onValueChange={setSelectedTab}>
        <TabsList className="grid w-full grid-cols-2 mb-6 h-auto">
          <TabsTrigger value="path" className="h-11">
            {t('learning.path-tab')}
          </TabsTrigger>
          <TabsTrigger value="recommendations" className="h-11">
            {t('learning.recommendations-tab')}
          </TabsTrigger>
        </TabsList>

        {/* Path Tab */}
        <TabsContent value="path" className="space-y-4">
          {stages.length > 0 ? (
            stages.map((stage: any) => {
              const colorClass = stageColorMap[stage.name] ?? 'bg-gray-500';
              return (
                <Card key={stage.order}>
                  <CardContent className="p-5">
                    <div className="flex items-center gap-2 mb-3">
                      <span className={`inline-block w-2 h-2 rounded-full ${colorClass}`} />
                      <h2 className="font-semibold">{stageLabel(stage.name)}</h2>
                    </div>

                    {stage.description && (
                      <p className="text-sm text-muted-foreground mb-3">{stage.description}</p>
                    )}

                    {stage.skills?.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mb-3">
                        {stage.skills.map((skill: string, i: number) => (
                          <Badge key={i} variant="outline" className="text-xs">
                            {skill}
                          </Badge>
                        ))}
                      </div>
                    )}

                    <Button
                      variant="outline"
                      className="h-11"
                      onClick={() => {
                        setSelectedStage(stage.order);
                        setSelectedTab('recommendations');
                      }}
                    >
                      {t('learning.view-recommendations')}
                    </Button>
                  </CardContent>
                </Card>
              );
            })
          ) : (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-12">
                <BookOpen className="h-10 w-10 text-muted-foreground mb-3" />
                <p className="text-muted-foreground text-sm">{t('learning.path-generating')}</p>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* Recommendations Tab */}
        <TabsContent value="recommendations" className="space-y-4">
          {stages.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm text-muted-foreground">{t('learning.select-stage')}</span>
              {stages.map((stage: any) => (
                <Button
                  key={stage.order}
                  variant={selectedStage === stage.order ? 'default' : 'outline'}
                  className="h-11"
                  aria-pressed={selectedStage === stage.order}
                  onClick={() => setSelectedStage(stage.order)}
                >
                  {stageLabel(stage.name)}
                </Button>
              ))}
            </div>
          )}

          {recLoading ? (
            <div className="flex justify-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
            </div>
          ) : recommendations?.articles?.length ? (
            <div className="space-y-3">
              {recommendations.articles.map((article: any) => (
                <Card
                  key={article.id}
                  className={`hover:shadow-sm transition-shadow ${article.is_completed ? 'opacity-60' : ''}`}
                >
                  <CardContent className="p-4 space-y-2">
                    <a
                      href={article.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-sm hover:text-primary transition-colors line-clamp-3 break-words"
                    >
                      {article.title}
                    </a>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-muted-foreground">{article.category}</span>
                      <Button
                        variant={article.is_completed ? 'secondary' : 'outline'}
                        className="h-11"
                        aria-pressed={!!article.is_completed}
                        onClick={() =>
                          completeArticleMutation.mutate({
                            articleId: article.id,
                            stageOrder: selectedStage,
                          })
                        }
                        disabled={completeArticleMutation.isPending}
                      >
                        <CheckCircle className="h-4 w-4 mr-2" aria-hidden="true" />
                        {article.is_completed ? t('learning.marked-read') : t('learning.mark-read')}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-12">
                <Lightbulb className="h-10 w-10 text-muted-foreground mb-3" />
                <p className="text-muted-foreground text-sm">{t('learning.no-recommendations')}</p>
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
