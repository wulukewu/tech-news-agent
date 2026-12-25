'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ExternalLink, ThumbsUp, ThumbsDown, Meh } from 'lucide-react';
import { toast } from '@/lib/toast';
import { getReminderHistory, submitFeedback, type ReminderHistoryItem } from '@/lib/api/reminders';
import { useI18n } from '@/contexts/I18nContext';
import { format } from 'date-fns';
import { zhTW, enUS } from 'date-fns/locale';
import { SettingsHeader } from '@/components/layout';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorMessage } from '@/components/ui/error-message';

const PAGE_SIZE = 10;

export default function ReminderHistoryPage() {
  const { t, locale } = useI18n();
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['reminder-history'],
    queryFn: () => getReminderHistory(50),
  });

  const handleFeedback = async (
    articleId: string,
    feedback: 'accurate' | 'inaccurate' | 'not_interested'
  ) => {
    try {
      await submitFeedback(articleId, feedback);
      toast.success(t('pages.reminders.history.feedback-saved'));
      refetch();
    } catch (error: unknown) {
      const apiErrorMsg =
        error && typeof error === 'object' && 'response' in error
          ? (error as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : null;
      toast.error(apiErrorMsg || t('pages.reminders.history.feedback-failed'));
    }
  };

  const history: ReminderHistoryItem[] = data?.history || [];
  const visible = history.slice(0, visibleCount);

  return (
    <div className="space-y-6">
      <SettingsHeader
        title={t('pages.reminders.history.title')}
        description={t('pages.reminders.history.description')}
      />

      {isLoading ? (
        <Skeleton className="h-40 rounded-lg" />
      ) : error ? (
        <ErrorMessage message={t('errors.server-error')} onRetry={() => refetch()} />
      ) : history.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-center text-muted-foreground">
            {t('pages.reminders.history.empty')}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {visible.map((item, index) => (
            <Card key={index}>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge variant={item.trigger_type === 'add' ? 'default' : 'secondary'}>
                      {item.trigger_type === 'add'
                        ? t('pages.reminders.history.trigger-add')
                        : t('pages.reminders.history.trigger-rate')}
                    </Badge>
                    <span className="text-sm text-muted-foreground">
                      {t('pages.reminders.match-percentage', {
                        percentage: Math.round(item.similarity_score * 100),
                      })}
                    </span>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {format(new Date(item.sent_at), 'PPp', {
                      locale: locale === 'zh-TW' ? zhTW : enUS,
                    })}
                  </span>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div>
                  <p className="text-sm text-muted-foreground">
                    {t('pages.reminders.history.trigger-article')}
                  </p>
                  <p className="font-medium">{item.trigger_article.title}</p>
                </div>

                <div>
                  <p className="text-sm text-muted-foreground">
                    {t('pages.reminders.history.recommended-article')}
                  </p>
                  <div className="flex items-center gap-2">
                    <p className="min-w-0 flex-1 break-words font-medium">
                      {item.recommended_article.title}
                    </p>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-11 w-11 flex-shrink-0"
                      aria-label={t('pages.reminders.history.open-article')}
                      onClick={() =>
                        window.open(item.recommended_article.url, '_blank', 'noopener,noreferrer')
                      }
                    >
                      <ExternalLink className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t">
                  <div className="flex items-center gap-2">
                    {item.clicked_at && (
                      <Badge variant="outline" className="text-green-600">
                        {t('pages.reminders.history.clicked')}
                      </Badge>
                    )}
                    {item.user_feedback && (
                      <Badge variant="outline">
                        {item.user_feedback === 'accurate'
                          ? t('pages.reminders.history.feedback-accurate')
                          : item.user_feedback === 'inaccurate'
                            ? t('pages.reminders.history.feedback-inaccurate')
                            : t('pages.reminders.history.feedback-uninterested')}
                      </Badge>
                    )}
                  </div>

                  {!item.user_feedback && item.recommended_article.id && (
                    <div className="flex gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-11 w-11"
                        aria-label={t('pages.reminders.history.feedback-accurate')}
                        onClick={() => handleFeedback(item.recommended_article.id!, 'accurate')}
                      >
                        <ThumbsUp className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-11 w-11"
                        aria-label={t('pages.reminders.history.feedback-inaccurate')}
                        onClick={() => handleFeedback(item.recommended_article.id!, 'inaccurate')}
                      >
                        <ThumbsDown className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-11 w-11"
                        aria-label={t('pages.reminders.history.feedback-uninterested')}
                        onClick={() =>
                          handleFeedback(item.recommended_article.id!, 'not_interested')
                        }
                      >
                        <Meh className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
          {history.length > visible.length && (
            <Button
              variant="outline"
              className="min-h-[44px] w-full"
              onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
            >
              {t('buttons.load-more')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
