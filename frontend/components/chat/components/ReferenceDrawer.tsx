'use client';

import React, { useState } from 'react';
import { useI18n } from '@/contexts/I18nContext';
import { Button } from '@/components/ui/button';
import { ArticleGuide, GuideBody } from '@/components/article-card/ArticleGuide';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { ReadingGuide } from '@/types/article';
import {
  BookOpen,
  Copy,
  Check,
  ExternalLink,
  MessageSquare,
  Sparkles,
  ChevronDown,
  Clock,
  Zap,
} from 'lucide-react';

export interface DrawerArticle {
  id: string;
  title: string;
  url: string;
  summary: string | null;
  readingGuide?: ReadingGuide | null;
  category: string;
  tinkeringIndex?: number;
  readingTime?: number;
  keyInsights?: string[];
  actionableTakeaway?: string | null;
  feedName?: string;
  publishedAt?: string | null;
}

interface ReferenceDrawerProps {
  articles: DrawerArticle[];
  selectedArticleId: string | null;
  onSelectArticle: (id: string) => void;
  onQuickAsk: (prompt: string) => void;
}

export function ReferenceDrawer({
  articles,
  selectedArticleId,
  onSelectArticle,
  onQuickAsk,
  className,
  hideHeading,
}: ReferenceDrawerProps & { className?: string; hideHeading?: boolean }) {
  const { t } = useI18n();
  const [copiedStates, setCopiedStates] = useState<{ [key: string]: boolean }>({});
  const [dropdownOpen, setDropdownOpen] = useState(false);

  // Active article based on selected id or fallback to first
  const activeArticle = articles.find((a) => a.id === selectedArticleId) || articles[0] || null;

  const guide = activeArticle?.readingGuide?.verdict ? activeArticle.readingGuide : null;

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedStates((prev) => ({ ...prev, [key]: true }));
    setTimeout(() => {
      setCopiedStates((prev) => ({ ...prev, [key]: false }));
    }, 2000);
  };

  const getTinkeringColor = (index: number) => {
    if (index >= 4) return 'bg-destructive/10 text-destructive border-destructive/20';
    if (index >= 3) return 'bg-warning/10 text-warning border-warning/20';
    return 'bg-success/10 text-success border-success/20';
  };

  const getRelevanceColor = (score?: number) => {
    if (!score) return 'bg-primary/10 text-primary';
    if (score >= 80) return 'bg-success/10 text-success';
    if (score >= 50) return 'bg-info/10 text-info';
    return 'bg-muted text-muted-foreground';
  };

  // Pre-configured templates for quick asking
  const quickQuestions = activeArticle
    ? (['conclusion', 'practice', 'background', 'roadmap'] as const).map((kind) => ({
        label: t(`chat.quick-prompt-${kind}`),
        prompt: t(`chat.quick-prompt-${kind}-text`, {
          title: activeArticle.title,
          category: activeArticle.category,
        }),
      }))
    : [];

  return (
    <aside
      className={cn('relative flex min-h-0 flex-col overflow-hidden bg-background', className)}
      aria-label={t('chat.contextual-drawer-label')}
    >
      {/* Title Header */}
      {!hideHeading && (
        <div className="flex items-center justify-between px-4 py-3 border-b bg-background/50 backdrop-blur">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <BookOpen className="h-4 w-4 text-primary" aria-hidden="true" />
            {t('chat.contextual-drawer-title')}
          </h2>
          {articles.length > 0 && (
            <Badge variant="outline" className="text-xs bg-primary/5">
              {articles.length}
            </Badge>
          )}
        </div>
      )}

      {articles.length === 0 ? (
        <div className="flex flex-col items-center justify-center flex-1 p-6 text-center text-muted-foreground">
          <BookOpen className="h-10 w-10 text-muted/30 mb-3 stroke-[1.5]" />
          <p className="text-sm">{t('chat.no-reference-article')}</p>
        </div>
      ) : (
        <div className="flex flex-col flex-1 overflow-hidden">
          {/* Article Switcher Dropdown (if multiple articles exist) */}
          {articles.length > 1 && (
            <div className="p-3 border-b bg-muted/10 relative z-50">
              <button
                onClick={() => setDropdownOpen((o) => !o)}
                className="min-h-11 w-full flex items-center justify-between px-3 py-2 bg-background border rounded-lg text-sm hover:border-primary transition-all duration-200 shadow-sm text-left font-medium text-foreground cursor-pointer"
              >
                <span className="min-w-0 truncate flex-1 pr-2">{activeArticle?.title}</span>
                <ChevronDown
                  className={cn(
                    'h-4 w-4 text-muted-foreground transition-transform duration-200 flex-shrink-0',
                    dropdownOpen && 'rotate-180'
                  )}
                />
              </button>
              {dropdownOpen && (
                <div className="absolute top-[calc(100%-4px)] left-3 right-3 mt-1 bg-popover border rounded-lg shadow-xl overflow-hidden max-h-60 overflow-y-auto animate-in fade-in slide-in-from-top-1 duration-150 z-[100]">
                  {articles.map((art) => (
                    <button
                      key={art.id}
                      onClick={() => {
                        onSelectArticle(art.id);
                        setDropdownOpen(false);
                      }}
                      className={cn(
                        'min-h-11 w-full text-left px-3 py-2 text-xs border-b last:border-b-0 hover:bg-muted transition-colors truncate block cursor-pointer',
                        art.id === activeArticle?.id
                          ? 'bg-primary/5 font-semibold text-primary'
                          : 'text-foreground'
                      )}
                    >
                      {art.title}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeArticle && (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="flex flex-col gap-5 break-words p-4">
                {/* Meta details */}
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {/* Category badge */}
                  <Badge
                    variant="secondary"
                    className="bg-primary/5 text-primary border border-primary/10"
                  >
                    {activeArticle.category}
                  </Badge>

                  {/* Feed name */}
                  {activeArticle.feedName && (
                    <span className="text-muted-foreground border-r pr-2 py-0.5 max-w-[120px] truncate">
                      {activeArticle.feedName}
                    </span>
                  )}

                  {/* Reading Time */}
                  {activeArticle.readingTime && (
                    <span className="text-muted-foreground flex items-center gap-1 border-r pr-2 py-0.5">
                      <Clock className="h-3 w-3" />
                      {t('chat.read-minutes', { minutes: activeArticle.readingTime })}
                    </span>
                  )}

                  {/* Tinkering Index */}
                  {activeArticle.tinkeringIndex ? (
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded-full text-[10px] font-medium border flex items-center gap-0.5',
                        getTinkeringColor(activeArticle.tinkeringIndex)
                      )}
                    >
                      <Zap className="h-2.5 w-2.5 fill-current" />
                      {t('chat.tinkering-index', { value: activeArticle.tinkeringIndex })}
                    </span>
                  ) : null}
                </div>

                {/* Article Title */}
                <div>
                  <a
                    href={activeArticle.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group text-base font-semibold leading-snug text-foreground hover:text-primary transition-colors flex items-start gap-1"
                    aria-label={t('chat.article-read-aria', { title: activeArticle.title })}
                  >
                    <span className="group-hover:underline">{activeArticle.title}</span>
                    <ExternalLink className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary opacity-70 group-hover:opacity-100 flex-shrink-0 mt-1 transition-all" />
                  </a>
                </div>

                {guide && (
                  <div className="space-y-4 text-sm">
                    <GuideBody guide={guide} />
                  </div>
                )}

                {!guide && <ArticleGuide key={activeArticle.id} article={activeArticle} />}

                {/* AI Summary Section */}
                {!guide && activeArticle.summary && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center justify-between">
                      <span>{t('chat.article-summary')}</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleCopy(activeArticle.summary!, 'summary')}
                        className="h-6 px-1.5 text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
                        aria-label={t('chat.copy-to-clipboard')}
                      >
                        {copiedStates['summary'] ? (
                          <Check className="h-3 w-3 text-success mr-1" />
                        ) : (
                          <Copy className="h-3 w-3 mr-1" />
                        )}
                        {copiedStates['summary'] ? t('chat.copied') : t('chat.copy-to-clipboard')}
                      </Button>
                    </h3>
                    <div className="text-sm text-foreground bg-muted/30 border border-muted/50 rounded-xl p-3.5 leading-relaxed whitespace-pre-line shadow-inner">
                      {activeArticle.summary}
                    </div>
                  </div>
                )}

                {/* 1-sec technical takeaway */}
                {!guide && activeArticle.actionableTakeaway && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center justify-between">
                      <span>{t('chat.article-takeaway')}</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleCopy(activeArticle.actionableTakeaway!, 'takeaway')}
                        className="h-6 px-1.5 text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        {copiedStates['takeaway'] ? (
                          <Check className="h-3 w-3 text-success mr-1" />
                        ) : (
                          <Copy className="h-3 w-3 mr-1" />
                        )}
                        {copiedStates['takeaway'] ? t('chat.copied') : t('chat.copy-to-clipboard')}
                      </Button>
                    </h3>
                    <div className="text-sm font-medium text-primary bg-primary/5 border border-primary/10 rounded-xl p-3.5 leading-relaxed shadow-sm">
                      {activeArticle.actionableTakeaway}
                    </div>
                  </div>
                )}

                {/* Key Insights bullet points (if QA search result has them) */}
                {activeArticle.keyInsights && activeArticle.keyInsights.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                      {t('chat.article-key-insights')}
                    </h3>
                    <div className="flex flex-col gap-2.5">
                      {activeArticle.keyInsights.map((insight, idx) => (
                        <div
                          key={idx}
                          className="group/item flex flex-col gap-2 p-3 bg-muted/20 hover:bg-muted/40 border rounded-xl transition-all duration-200"
                        >
                          <p className="text-xs text-foreground leading-relaxed">{insight}</p>
                          <div className="flex items-center justify-end gap-1.5 opacity-60 group-hover/item:opacity-100 transition-opacity">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleCopy(insight, `insight-${idx}`)}
                              className="h-6 px-2 text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              {copiedStates[`insight-${idx}`] ? (
                                <Check className="h-3 w-3 text-success mr-1" />
                              ) : (
                                <Copy className="h-3 w-3 mr-1" />
                              )}
                              {copiedStates[`insight-${idx}`]
                                ? t('chat.copied')
                                : t('chat.copy-to-clipboard')}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => onQuickAsk(t('chat.quick-ask-insight', { insight }))}
                              className="h-6 px-2 text-[10px] text-primary hover:bg-primary/5 hover:text-primary cursor-pointer flex items-center gap-1"
                            >
                              <MessageSquare className="h-3 w-3" />
                              {t('chat.quick-ask')}
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Quick Prompts Recommendations (Always helpful for interactions) */}
                <div className="space-y-2 pt-2 border-t border-muted/50">
                  <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                    <Sparkles className="h-3.5 w-3.5 text-primary" />
                    <span>{t('chat.quick-prompts')}</span>
                  </h3>
                  <div className="flex flex-col gap-2">
                    {quickQuestions.map((q, idx) => (
                      <button
                        key={idx}
                        onClick={() => onQuickAsk(q.prompt)}
                        className="text-left text-xs p-2.5 rounded-xl border border-muted/60 bg-background hover:bg-primary/5 hover:text-primary hover:border-primary/20 transition-all duration-200 shadow-sm cursor-pointer block font-medium"
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
