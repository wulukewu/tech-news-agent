'use client';

import React, { Fragment } from 'react';
import { useI18n } from '@/contexts/I18nContext';
import { cn } from '@/lib/utils';
import { format } from 'date-fns';
import { type ConversationMessage } from '@/lib/api/conversations';
import { ArrowUpRight, Bot, User, ExternalLink, BookOpen, MessageSquare } from 'lucide-react';
import {
  type ArticleSummary,
  type QAResponse,
  ARTICLE_QUERY_KEYS,
  EXAMPLE_QUERY_KEYS,
} from '../types';
import { PlatformBadge } from '../PlatformBadge';

// ─── Minimal Safe Markdown Parser ──────────────────────────────────────────

interface Citations {
  max: number;
  /** Prefix of the article card ids in the same answer. */
  anchor: string;
}

function renderInlineMarkdown(text: string, citations?: Citations): React.ReactNode[] {
  const regex =
    /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|\[\d{1,2}(?:\s*[,、]\s*\d{1,2})*\]|https?:\/\/[^\s)\]，。、]+)/g;
  const parts = text.split(regex);

  return parts.map((part, index) => {
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={index}
          className="px-1.5 py-0.5 rounded bg-muted-foreground/10 text-muted-foreground font-mono text-xs border"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={index} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    const linkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    const bareUrl = /^https?:\/\//.test(part);
    if (linkMatch || bareUrl) {
      return (
        <a
          key={index}
          href={linkMatch ? linkMatch[2] : part}
          target="_blank"
          rel="noopener noreferrer"
          className="break-all text-primary underline hover:text-primary/80 transition-colors"
        >
          {linkMatch ? linkMatch[1] : part}
        </a>
      );
    }
    // Citation markers ([n] or [1, 2]) jump to the article card in the same answer.
    // Only active when citations is provided so other text with "[1]" stays plain.
    if (citations && /^\[\d{1,2}(?:\s*[,、]\s*\d{1,2})*\]$/.test(part)) {
      const numbers = part.match(/\d+/g)!.map(Number);
      if (numbers.every((n) => n >= 1 && n <= citations.max)) {
        return numbers.map((n) => (
          <a
            key={`${index}-${n}`}
            href={`#${citations.anchor}-${n}`}
            onClick={(e) => {
              e.preventDefault();
              const card = document.getElementById(`${citations.anchor}-${n}`);
              card?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
              card?.querySelector('a')?.focus({ preventScroll: true });
            }}
            className="px-0.5 text-primary font-medium hover:text-primary/80 transition-colors align-baseline"
          >
            [{n}]
          </a>
        ));
      }
    }
    return <Fragment key={index}>{part}</Fragment>;
  });
}

export function Markdown({
  content,
  className,
  citations,
}: {
  content: string;
  className?: string;
  /** When set, [n] citation markers render as links to the n-th article card. */
  citations?: Citations;
}) {
  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const elements: React.ReactNode[] = [];

  let inCodeBlock = false;
  let codeBlockLines: string[] = [];
  let codeBlockLang = '';

  let inList = false;
  let listItems: string[] = [];
  let listType: 'ul' | 'ol' = 'ul';
  let listStart = 1;

  const flushList = (key: number) => {
    if (listItems.length === 0) return;
    const ListTag = listType;
    elements.push(
      <ListTag
        key={`list-${key}`}
        {...(listType === 'ol' && { start: listStart })}
        className={
          listType === 'ul'
            ? 'list-disc pl-5 my-2 space-y-1 text-sm'
            : 'list-decimal pl-5 my-2 space-y-1 text-sm'
        }
      >
        {listItems.map((item, idx) => (
          <li key={idx} className="leading-relaxed">
            {renderInlineMarkdown(item, citations)}
          </li>
        ))}
      </ListTag>
    );
    listItems = [];
    inList = false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.trimStart().startsWith('```')) {
      if (inCodeBlock) {
        elements.push(
          <pre
            key={`code-${i}`}
            className="p-3 my-2 rounded-lg bg-card text-foreground font-mono text-xs overflow-x-auto border border-border"
          >
            {codeBlockLang && (
              <div className="text-[10px] text-muted-foreground uppercase font-semibold mb-1 border-b border-border pb-1">
                {codeBlockLang}
              </div>
            )}
            <code>{codeBlockLines.join('\n')}</code>
          </pre>
        );
        codeBlockLines = [];
        inCodeBlock = false;
      } else {
        flushList(i);
        inCodeBlock = true;
        codeBlockLang = line.trim().slice(3).trim();
      }
      continue;
    }

    if (inCodeBlock) {
      codeBlockLines.push(line);
      continue;
    }

    if (line.startsWith('> ')) {
      flushList(i);
      elements.push(
        <blockquote
          key={`quote-${i}`}
          className="my-2 border-l-2 border-signal pl-3 text-sm italic leading-relaxed text-muted-foreground"
        >
          {line.slice(2)}
        </blockquote>
      );
      continue;
    }

    const ulMatch = line.match(/^[-*]\s+(.*)$/);
    const olMatch = line.match(/^(\d+)\.\s+(.*)$/);

    if (ulMatch) {
      if (inList && listType !== 'ul') {
        flushList(i);
      }
      inList = true;
      listType = 'ul';
      listItems.push(ulMatch[1]);
      continue;
    }

    if (olMatch) {
      if (inList && listType !== 'ol') {
        flushList(i);
      }
      if (!inList) listStart = Number(olMatch[1]);
      inList = true;
      listType = 'ol';
      listItems.push(olMatch[2]);
      continue;
    }

    if (line.trim() === '') {
      flushList(i);
      continue;
    }

    flushList(i);

    const headerMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headerMatch) {
      const level = headerMatch[1].length;
      const text = headerMatch[2];
      const HeadingTag = `h${level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
      const sizeMap = {
        h1: 'text-xl font-bold mt-4 mb-2 border-b pb-1',
        h2: 'text-lg font-bold mt-3 mb-2',
        h3: 'text-base font-semibold mt-2 mb-1',
        h4: 'text-sm font-semibold mt-2 mb-1',
        h5: 'text-xs font-semibold mt-1 mb-1',
        h6: 'text-xs font-semibold mt-1 mb-1',
      };
      const sizeClasses = sizeMap[HeadingTag];

      elements.push(
        <HeadingTag key={`h-${i}`} className={cn(sizeClasses, 'text-foreground')}>
          {renderInlineMarkdown(text, citations)}
        </HeadingTag>
      );
      continue;
    }

    elements.push(
      <p key={`p-${i}`} className="my-1.5 leading-relaxed text-sm">
        {renderInlineMarkdown(line, citations)}
      </p>
    );
  }

  flushList(lines.length);
  if (inCodeBlock) {
    elements.push(
      <pre
        key="code-open"
        className="p-3 my-2 rounded-lg bg-card text-foreground text-xs overflow-x-auto"
      >
        <code>{codeBlockLines.join('\n')}</code>
      </pre>
    );
  }

  return <div className={cn('min-w-0 space-y-1 break-words', className)}>{elements}</div>;
}

/** One source below an answer; its number is the one cited in the text. */
function SourceRow({
  article,
  number,
  id,
}: {
  article: ArticleSummary;
  number: number;
  id: string;
}) {
  const { t, locale } = useI18n();
  const published = article.published_at ? new Date(article.published_at) : null;
  return (
    <li id={id} className="flex scroll-mt-4 gap-3 px-4 py-2.5">
      <span className="pt-0.5 text-xs tabular-nums text-muted-foreground" aria-hidden="true">
        {number}
      </span>
      <div className="min-w-0">
        <a
          href={article.url}
          target="_blank"
          rel="noopener noreferrer"
          className="break-words text-sm font-medium leading-snug hover:text-primary hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t('chat.article-read-aria', { title: article.title })}
        >
          {article.title}
          <ExternalLink
            className="ml-1.5 inline h-3.5 w-3.5 text-muted-foreground"
            aria-hidden="true"
          />
        </a>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {[
            article.category,
            published && !isNaN(published.getTime()) && published.toLocaleDateString(locale),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
    </li>
  );
}

// ─── Preference Ack Card ──────────────────────────────────────────────────────

export function PreferenceAckCard({
  insights,
  recommendations,
}: {
  insights: string[];
  recommendations: string[];
}) {
  return (
    <div className="flex items-start gap-3">
      <div className="flex-shrink-0 h-8 w-8 rounded-full bg-success/10 flex items-center justify-center">
        <Bot className="h-4 w-4 text-success" aria-hidden="true" />
      </div>
      <div className="flex-1 rounded-2xl rounded-tl-sm border border-success/30 bg-success/10 px-4 py-3 space-y-2">
        {insights.map((line, i) => (
          <p key={i} className="text-sm text-success">
            {renderInlineMarkdown(line)}
          </p>
        ))}
        {recommendations.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {recommendations.map((rec, i) => (
              <span
                key={i}
                className="text-xs text-muted-foreground bg-background/60 rounded-full px-2 py-1 border"
              >
                {rec}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Other Ack Card ───────────────────────────────────────────────────────────

export function OtherAckCard({
  insights,
  recommendations,
  onFollowUp,
}: {
  insights: string[];
  recommendations: string[];
  onFollowUp: (q: string) => void;
}) {
  return (
    <div className="flex items-start gap-3">
      <div className="flex-shrink-0 h-8 w-8 rounded-full bg-muted flex items-center justify-center">
        <Bot className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      </div>
      <div className="flex-1 rounded-2xl rounded-tl-sm bg-muted px-4 py-3 space-y-2">
        {insights.map((line, i) => (
          <p key={i} className="text-sm">
            {renderInlineMarkdown(line)}
          </p>
        ))}
        {recommendations.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {recommendations.map((rec, i) => (
              <button
                key={i}
                onClick={() => onFollowUp(rec)}
                className="min-h-11 rounded-full border bg-background px-3 py-1.5 text-left text-xs hover:bg-primary hover:text-primary-foreground hover:border-primary transition-colors cursor-pointer"
              >
                {rec}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Assistant answer ─────────────────────────────────────────────────────────

export function AssistantAnswer({
  messageId,
  response,
  onFollowUp,
}: {
  messageId: string;
  response: QAResponse;
  onFollowUp: (q: string) => void;
}) {
  const { t } = useI18n();
  const citations = response.articles.length
    ? { max: response.articles.length, anchor: `cite-${messageId}` }
    : undefined;

  // Intent-aware rendering
  if (response.intent === 'preference') {
    return (
      <PreferenceAckCard insights={response.insights} recommendations={response.recommendations} />
    );
  }
  if (response.intent === 'other') {
    return (
      <OtherAckCard
        insights={response.insights}
        recommendations={response.recommendations}
        onFollowUp={onFollowUp}
      />
    );
  }
  return (
    <div className="flex items-start gap-3">
      <div
        className="flex-shrink-0 h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center"
        aria-hidden="true"
      >
        <Bot className="h-4 w-4 text-primary" />
      </div>
      <div className="flex-1 space-y-4 min-w-0">
        {response.insights && response.insights.length > 0 && (
          <div className="max-w-[75ch]">
            {response.insights.map((insight, i) => (
              <Markdown key={i} content={insight} citations={citations} />
            ))}
          </div>
        )}
        {response.articles && response.articles.length > 0 && (
          <section aria-label={t('chat.related-articles', { count: response.articles.length })}>
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              {t('chat.related-articles', { count: response.articles.length })}
            </h3>
            <ol className="divide-y rounded-xl border bg-card">
              {response.articles.map((article, index) => (
                <SourceRow
                  key={article.article_id}
                  article={article}
                  number={index + 1}
                  id={`cite-${messageId}-${index + 1}`}
                />
              ))}
            </ol>
          </section>
        )}
        {response.recommendations && response.recommendations.length > 0 && (
          <section aria-label={t('chat.further-reading')}>
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              {t('chat.further-reading')}
            </h3>
            <div className="flex flex-wrap gap-2">
              {response.recommendations.map((rec, i) => (
                <button
                  key={i}
                  onClick={() => onFollowUp(rec)}
                  className={cn(
                    'min-h-11 rounded-full border px-3 py-1.5 text-left text-xs',
                    'bg-background hover:bg-primary hover:text-primary-foreground hover:border-primary',
                    'transition-colors duration-200 cursor-pointer',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1'
                  )}
                  aria-label={t('chat.follow-up-aria', { question: rec })}
                >
                  {rec}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Unified footer area */}
        <div className="flex items-center gap-1.5 pt-1">
          {response.response_time > 0 && (
            <span className="text-xs text-muted-foreground">
              {t('chat.response-time', { seconds: response.response_time.toFixed(2) })}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Plain message bubble ─────────────────────────────────────────────────────

export function MessageBubble({ message }: { message: ConversationMessage }) {
  const isUser = message.role === 'user';
  const date = new Date(message.created_at);
  const timeDisplay = isNaN(date.getTime()) ? '' : format(date, 'HH:mm');

  return (
    <div className={cn('flex items-end gap-2', isUser ? 'flex-row-reverse' : 'flex-row')}>
      <div
        className={cn(
          'flex-shrink-0 h-7 w-7 rounded-full flex items-center justify-center',
          isUser ? 'bg-primary/10' : 'bg-muted'
        )}
        aria-hidden="true"
      >
        {isUser ? (
          <User className="h-3.5 w-3.5 text-primary" />
        ) : (
          <Bot className="h-3.5 w-3.5 text-muted-foreground" />
        )}
      </div>
      <div
        className={cn(
          'flex min-w-0 max-w-[85%] flex-col gap-1 md:max-w-[75%]',
          isUser ? 'items-end' : 'items-start'
        )}
      >
        <div
          className={cn(
            'max-w-full rounded-2xl px-4 py-2.5 text-sm leading-relaxed',
            isUser
              ? 'rounded-tr-sm bg-primary text-primary-foreground [&_a]:text-primary-foreground'
              : 'rounded-tl-sm bg-muted text-foreground'
          )}
        >
          <Markdown content={message.content} />
        </div>
        <div className="flex items-center gap-1.5">
          {timeDisplay && <span className="text-xs text-muted-foreground">{timeDisplay}</span>}
          {message.platform === 'discord' && <PlatformBadge platform="discord" />}
        </div>
      </div>
    </div>
  );
}

// ─── Empty State ──────────────────────────────────────────────────────────────

export function EmptyState({
  onExampleClick,
  articleTitle,
  summaryOnly,
}: {
  onExampleClick: (q: string) => void;
  /** Suggest questions about this article instead */
  articleTitle?: string;
  summaryOnly?: boolean;
}) {
  const { t } = useI18n();
  // 由連結進入時，文章詳情載入前可能還沒有標題。
  const aboutArticle = articleTitle !== undefined;
  const suggestions = aboutArticle ? ARTICLE_QUERY_KEYS : EXAMPLE_QUERY_KEYS;
  const articleDescription = summaryOnly
    ? t('chat.article-summary-only')
    : t('chat.article-available');
  return (
    <div className="flex min-h-full flex-col items-center justify-center px-1 py-6 text-center">
      <div className="mb-4 flex h-8 items-end gap-1.5" aria-hidden="true">
        <span className="h-3 w-1.5 rounded-full bg-primary" />
        <span className="h-5 w-1.5 rounded-full bg-primary" />
        <span className="h-6 w-1.5 rounded-full bg-signal" />
        <span className="h-8 w-1.5 rounded-full bg-signal" />
      </div>
      <h2 className="mb-2 max-w-xl text-balance break-words text-xl font-extrabold sm:text-3xl">
        {articleTitle || t('chat.empty-title')}
      </h2>
      <p className="mb-6 max-w-md text-balance text-sm text-muted-foreground">
        {aboutArticle ? articleDescription : t('chat.empty-description')}
      </p>
      <div className="w-full max-w-lg space-y-2">
        <p className="mb-3 text-left text-sm font-medium text-signal">
          {t('chat.example-queries-label')}
        </p>
        {suggestions.map((key) => (
          <button
            key={key}
            onClick={() => onExampleClick(t(key))}
            className={cn(
              'surface flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-left text-sm sm:text-base',
              'hover:border-primary/50 hover:text-primary',
              'transition-colors duration-200 cursor-pointer',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1'
            )}
          >
            {t(key)}
            <ArrowUpRight className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
  );
}
