'use client';

import { BookOpen, Clock, TrendingUp } from 'lucide-react';
import { useI18n } from '@/contexts/I18nContext';
import type { LearningGoal } from '@/lib/api/learning-path';

export function GoalMeta({ goal }: { goal: LearningGoal }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span className="flex items-center gap-1">
        <BookOpen className="h-3 w-3" aria-hidden="true" />
        {goal.target_skill}
      </span>
      <span className="flex items-center gap-1">
        <Clock className="h-3 w-3" aria-hidden="true" />
        {t('learning.estimated-hours', { hours: goal.estimated_hours })}
      </span>
      <span className="flex items-center gap-1">
        <TrendingUp className="h-3 w-3" aria-hidden="true" />
        {t('learning.difficulty', { level: goal.difficulty_level })}
      </span>
    </div>
  );
}
