'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Brain, Send, ChevronDown, ChevronUp, Save, Sparkles, RefreshCw } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { ErrorMessage } from '@/components/ui/error-message';
import { SettingsHeader } from '@/components/layout';
import { Button } from '@/components/ui/button';
import { RefreshButton } from '@/components/ui/refresh-button';
import { toast } from '@/lib/toast';
import {
  getPendingConversations,
  respondToConversation,
  getPreferences,
  getLearningSettings,
  updateLearningSettings,
  triggerLearning,
  getPreferenceSummary,
  updatePreferenceSummary,
  completeOnboarding,
  ONBOARDING_CATEGORIES,
  type LearningConversation,
  type PreferenceModel,
  type LearningSettings,
} from '@/lib/api/proactive-learning';
import { useI18n } from '@/contexts/I18nContext';
import { useReadingSession } from '@/contexts/ReadingSession';
import { useRefreshDiscovery } from '@/lib/hooks/useDiscovery';

// ── Helpers ──────────────────────────────────────────────────────────────────

function WeightBar({ label, value }: { label: string; value: number }) {
  const pct = Math.round(value * 100);
  const color = value >= 0.7 ? 'bg-success' : value >= 0.4 ? 'bg-primary' : 'bg-muted-foreground';
  return (
    <div className="flex items-center gap-3">
      <span className="w-24 truncate text-sm capitalize sm:w-32">{label}</span>
      <div className="flex-1 h-2 rounded-full bg-muted overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ${color}`}
          style={{ width: `${pct}%` }}
          role="progressbar"
          aria-label={label}
          aria-valuenow={pct}
          aria-valuemax={100}
        />
      </div>
      <span className="text-xs text-muted-foreground w-8 text-right">{pct}%</span>
    </div>
  );
}

// ── Onboarding ────────────────────────────────────────────────────────────────

function OnboardingCard({
  onComplete,
}: {
  onComplete: (conv: LearningConversation | null) => void;
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);

  const toggle = (cat: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(cat)) next.add(cat);
      return next;
    });

  const handleSubmit = async () => {
    if (selected.size === 0) return;
    setSubmitting(true);
    try {
      const result = await completeOnboarding([...selected]);
      toast.success(t('preferences.saved'));
      onComplete(result.initial_conversation);
    } catch {
      toast.error(t('preferences.save-failed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-xl border bg-card p-6 shadow-sm space-y-5">
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
          <Sparkles className="h-5 w-5 text-primary" aria-hidden="true" />
        </div>
        <div>
          <h2 className="text-base font-semibold">{t('preferences.onboarding-title')}</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t('preferences.onboarding-description')}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {ONBOARDING_CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            aria-pressed={selected.has(cat)}
            onClick={() => toggle(cat)}
            className={`min-h-[44px] rounded-full px-4 border transition-colors cursor-pointer ${
              selected.has(cat)
                ? 'bg-primary text-primary-foreground border-primary'
                : 'bg-background hover:bg-muted border-border'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      <Button
        onClick={handleSubmit}
        disabled={submitting || selected.size === 0}
        className="min-h-[44px] w-full sm:w-auto"
      >
        {submitting ? (
          <RefreshCw
            className="h-4 w-4 mr-2 animate-[spin_1.5s_linear_infinite]"
            aria-hidden="true"
          />
        ) : (
          <Sparkles className="h-4 w-4 mr-2" aria-hidden="true" />
        )}
        {submitting
          ? t('preferences.saving')
          : t('preferences.get-started', { count: selected.size })}
      </Button>
    </div>
  );
}

// ── Conversation Card ─────────────────────────────────────────────────────────

function ConversationCard({
  conv,
  onAnswered,
}: {
  conv: LearningConversation;
  onAnswered: (id: string) => void;
}) {
  const { t } = useI18n();
  const [response, setResponse] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);

  const handleSubmit = async () => {
    const answer = selectedOption ?? response.trim();
    if (!answer) return;
    setSubmitting(true);
    try {
      await respondToConversation(conv.id, answer);
      toast.success(t('preferences.response-submitted'));
      onAnswered(conv.id);
    } catch {
      toast.error(t('preferences.response-failed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-xl border bg-card p-5 shadow-sm space-y-4 transition-all duration-200 hover:shadow-md group">
      <div className="flex items-start gap-3">
        <div className="p-1 rounded-lg bg-primary/10 text-primary transition-transform duration-200 group-hover:scale-[1.01]">
          <Brain className="h-5 w-5" aria-hidden="true" />
        </div>
        <p className="text-sm font-medium leading-relaxed">{conv.question}</p>
      </div>

      {conv.options ? (
        <div className="flex flex-wrap gap-2 animate-in fade-in duration-500 delay-300">
          {conv.options.filter(Boolean).map((opt, index) => (
            <button
              key={opt}
              onClick={() => setSelectedOption(opt === selectedOption ? null : opt)}
              className={`px-3 py-1.5 rounded-full text-sm border transition-all duration-200 cursor-pointer hover:scale-[1.02] animate-in zoom-in-50 duration-300 ${
                selectedOption === opt
                  ? 'bg-primary text-primary-foreground border-primary scale-105 shadow-md'
                  : 'bg-background hover:bg-muted border-border'
              }`}
              style={{ animationDelay: `${400 + index * 100}ms` }}
            >
              {opt}
            </button>
          ))}
        </div>
      ) : (
        <textarea
          value={response}
          onChange={(e) => setResponse(e.target.value)}
          placeholder={t('preferences.response-placeholder')}
          rows={2}
          className="w-full rounded-lg border bg-background px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring transition-all duration-300 hover:shadow-sm focus:shadow-md animate-in slide-in-from-bottom-2 duration-500 delay-300"
          aria-label={t('preferences.response-placeholder')}
        />
      )}

      <Button
        size="sm"
        onClick={handleSubmit}
        disabled={submitting || (!selectedOption && !response.trim())}
        className="cursor-pointer transition-all duration-300 hover:scale-[1.02] hover:shadow-md animate-in slide-in-from-left-2 duration-500 delay-500"
      >
        <Send
          className="h-3.5 w-3.5 mr-1.5 transition-transform duration-300 hover:translate-x-0.5"
          aria-hidden="true"
        />
        {submitting ? t('preferences.submitting') : t('preferences.submit')}
      </Button>
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function PreferencesPage() {
  const { t } = useI18n();
  const { drafts } = useReadingSession();
  const refreshDiscovery = useRefreshDiscovery();
  const [conversations, setConversations] = useState<LearningConversation[]>([]);
  const [prefs, setPrefs] = useState<PreferenceModel | null>(null);
  const [settings, setSettings] = useState<LearningSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [triggering, setTriggering] = useState(false);
  const [showWeights, setShowWeights] = useState(true);
  const [summary, setSummary] = useState<string>('');
  const [summaryUpdatedAt, setSummaryUpdatedAt] = useState<string | null>(null);
  const [savingSummary, setSavingSummary] = useState(false);

  const [loadFailed, setLoadFailed] = useState(false);
  const latestLoad = useRef(0);

  const load = useCallback(async () => {
    const loadId = ++latestLoad.current;
    const draftAtStart = drafts.get('preferences');
    setLoading(true);
    setLoadFailed(false);
    try {
      const [convData, prefsData, settingsData, summaryData] = await Promise.all([
        getPendingConversations(),
        getPreferences(),
        getLearningSettings(),
        getPreferenceSummary(),
      ]);
      if (loadId !== latestLoad.current) return;
      setConversations(convData.conversations);
      setPrefs(prefsData);
      setSettings(settingsData);
      // 載入期間若剛好儲存成功，沿用送出的內容，避免較舊的回應蓋過它。
      setSummary(drafts.get('preferences') ?? draftAtStart ?? summaryData.preference_summary ?? '');
      setSummaryUpdatedAt(summaryData.summary_updated_at);
    } catch {
      if (loadId === latestLoad.current) setLoadFailed(true);
    } finally {
      if (loadId === latestLoad.current) setLoading(false);
    }
  }, [drafts]);

  useEffect(() => {
    load();
  }, [load]);

  const handleAnswered = (id: string) => {
    setConversations((prev) => prev.filter((c) => c.id !== id));
  };

  const handleOnboardingComplete = (newConv: LearningConversation | null) => {
    load().then(() => {
      if (newConv) {
        setConversations((prev) => [newConv, ...prev.filter((c) => c.id !== newConv.id)]);
      }
    });
  };

  const handleToggleLearning = async () => {
    if (!settings) return;
    const newVal = !settings.learning_enabled;
    try {
      await updateLearningSettings({ learning_enabled: newVal });
      setSettings((s) => (s ? { ...s, learning_enabled: newVal } : s));
      void refreshDiscovery();
      toast.success(t('preferences.settings-updated'));
    } catch {
      toast.error(t('preferences.settings-failed'));
    }
  };

  const handleTrigger = async () => {
    setTriggering(true);
    try {
      const result = await triggerLearning();
      if (result.triggered && result.conversation) {
        setConversations((prev) => [result.conversation!, ...prev]);
        toast.success(t('preferences.new-question'));
      } else {
        toast.success(result.reason ?? t('preferences.no-pending'));
      }
    } catch {
      toast.error(t('preferences.trigger-failed'));
    } finally {
      setTriggering(false);
    }
  };

  const weights = prefs?.category_weights ?? {};
  const hasWeights = Object.keys(weights).length > 0;

  return (
    <div className="space-y-6">
      <SettingsHeader
        title={t('preferences.title')}
        description={t('preferences.description')}
        action={
          hasWeights && (
            <RefreshButton
              isLoading={triggering}
              onClick={handleTrigger}
              disabled={settings?.learning_enabled === false}
              size="sm"
              className="min-h-[44px]"
            >
              {t('preferences.analyse-now')}
            </RefreshButton>
          )
        }
      />

      {loading ? (
        <div className="space-y-4">
          {[1, 2].map((i) => (
            <div
              key={i}
              className="h-24 rounded-xl bg-muted animate-[pulse_3s_ease-in-out_infinite]"
              style={{ animationDelay: `${i * 200}ms` }}
            />
          ))}
        </div>
      ) : loadFailed ? (
        <ErrorMessage message={t('preferences.load-failed')} onRetry={load} />
      ) : (
        <div className="space-y-6">
          {!hasWeights && <OnboardingCard onComplete={handleOnboardingComplete} />}

          {/* Settings card */}
          {settings && (
            <div className="rounded-xl border bg-card p-5 shadow-sm animate-in fade-in slide-in-from-left-4 duration-500 delay-300 hover:shadow-md transition-all">
              <div className="flex items-center justify-between gap-6">
                <div className="animate-in slide-in-from-left-2 duration-500 delay-400">
                  <h2 className="text-base font-semibold">{t('preferences.proactive-learning')}</h2>
                  <p className="text-xs text-muted-foreground">
                    {t('preferences.conversations-this-week', {
                      current: settings.conversations_this_week,
                      max: settings.max_weekly_conversations,
                    })}
                  </p>
                  {conversations.length === 0 && settings.learning_enabled && (
                    <p className="mt-1 text-sm text-muted-foreground">
                      {t('preferences.no-pending')}
                    </p>
                  )}
                </div>
                <Switch
                  checked={settings.learning_enabled}
                  onCheckedChange={handleToggleLearning}
                  aria-label={t('preferences.proactive-learning')}
                />
              </div>
            </div>
          )}

          {/* Pending conversations */}
          {settings?.learning_enabled && conversations.length > 0 && (
            <section
              aria-labelledby="conversations-heading"
              className="animate-in fade-in slide-in-from-bottom-4 duration-500 delay-400"
            >
              <h2 id="conversations-heading" className="text-base font-semibold mb-3">
                {t('preferences.pending-questions')}
                <span className="ml-2 text-xs bg-primary/10 text-primary rounded-full px-2 py-0.5 animate-in zoom-in-50 duration-300 delay-500">
                  {conversations.length}
                </span>
              </h2>
              <div className="space-y-3">
                {conversations.map((conv, index) => (
                  <div key={conv.id} style={{ animationDelay: `${600 + index * 150}ms` }}>
                    <ConversationCard conv={conv} onAnswered={handleAnswered} />
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Preference summary */}
          <section
            aria-labelledby="summary-heading"
            className="animate-in fade-in slide-in-from-right-4 duration-500 delay-500"
          >
            <h2 id="summary-heading" className="text-base font-semibold mb-3">
              {t('preferences.preference-summary-title')}
            </h2>
            <div className="rounded-xl border bg-card p-5 shadow-sm space-y-3 hover:shadow-md transition-all">
              <p className="text-xs text-muted-foreground animate-in slide-in-from-top-2 duration-500 delay-600">
                {t('preferences.preference-summary-desc')}
                {summaryUpdatedAt &&
                  ` ${t('preferences.last-updated', { date: summaryUpdatedAt.slice(0, 10) })}`}
              </p>
              <textarea
                value={summary}
                onChange={(e) => {
                  const value = e.target.value;
                  drafts.set('preferences', value);
                  setSummary(value);
                }}
                placeholder={t('preferences.preference-summary-placeholder')}
                rows={4}
                aria-labelledby="summary-heading"
                className="w-full rounded-lg border bg-background px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring transition-all duration-300 hover:shadow-sm focus:shadow-md animate-in slide-in-from-bottom-2 duration-500 delay-700"
              />
              <Button
                size="sm"
                onClick={async () => {
                  setSavingSummary(true);
                  try {
                    await updatePreferenceSummary(summary);
                    if (drafts.get('preferences') === summary) drafts.delete('preferences');
                    toast.success(t('preferences.preference-summary-saved'));
                  } catch {
                    toast.error(t('preferences.preference-summary-save-failed'));
                  } finally {
                    setSavingSummary(false);
                  }
                }}
                disabled={savingSummary}
                className="min-h-[44px] cursor-pointer"
              >
                <Save className="h-3.5 w-3.5 mr-1.5 transition-transform duration-300 hover:rotate-12" />
                {savingSummary ? t('preferences.saving') : t('buttons.save')}
              </Button>
            </div>
          </section>

          {/* Category weights */}
          {hasWeights && (
            <section
              aria-labelledby="weights-heading"
              className="animate-in fade-in slide-in-from-left-4 duration-500 delay-600"
            >
              <button
                className="flex items-center gap-2 text-base font-semibold mb-3 cursor-pointer hover:text-primary transition-all duration-300 hover:scale-[1.02]"
                onClick={() => setShowWeights((v) => !v)}
                aria-expanded={showWeights}
                id="weights-heading"
              >
                {t('preferences.interest-weights')}
                <div className="transition-transform duration-200">
                  {showWeights ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </div>
              </button>

              {showWeights && (
                <div className="rounded-xl border bg-card p-5 shadow-sm space-y-3 hover:shadow-md transition-all animate-in slide-in-from-bottom-4 duration-500">
                  {Object.entries(weights)
                    .sort(([, a], [, b]) => b - a)
                    .map(([cat, w]) => (
                      <WeightBar key={cat} label={cat} value={w} />
                    ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
