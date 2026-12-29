'use client';

import React from 'react';
import { useI18n } from '@/contexts/I18nContext';
import { Bot, Loader2 } from 'lucide-react';
import { type ConversationMessage } from '@/lib/api/conversations';
import { type ArticleSummary, type QAResponse } from '../types';
import { AssistantAnswer, MessageBubble, EmptyState } from './MessageComponents';

function toResponse(msg: ConversationMessage): QAResponse | null {
  const meta = msg.metadata;
  if (!meta || (!meta.articles && !meta.insights)) return null;
  return {
    query: '',
    articles: (meta.articles as ArticleSummary[]) ?? [],
    insights: (meta.insights as string[]) ?? [],
    recommendations: (meta.recommendations as string[]) ?? [],
    conversation_id: msg.conversation_id,
    response_time: Number(meta.response_time) || 0,
    intent: (meta.intent as QAResponse['intent']) || 'question',
  };
}

export function MessageList({
  messages,
  sending,
  onAsk,
  articleTitle,
  summaryOnly,
}: {
  messages: ConversationMessage[];
  sending: boolean;
  onAsk: (question: string) => void;
  /** Set when the conversation starts from an article */
  articleTitle?: string;
  summaryOnly?: boolean;
}) {
  const { t } = useI18n();

  if (messages.length === 0) {
    return (
      <EmptyState onExampleClick={onAsk} articleTitle={articleTitle} summaryOnly={summaryOnly} />
    );
  }

  return (
    <>
      {messages.map((msg) => {
        const response = msg.role === 'assistant' ? toResponse(msg) : null;
        return response ? (
          <AssistantAnswer key={msg.id} messageId={msg.id} response={response} onFollowUp={onAsk} />
        ) : (
          <MessageBubble key={msg.id} message={msg} />
        );
      })}
      {sending && (
        <div className="flex items-start gap-3" role="status">
          <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-primary/10">
            <Bot className="h-4 w-4 text-primary" aria-hidden="true" />
          </div>
          <div className="flex items-center gap-2 rounded-2xl rounded-tl-sm bg-muted px-4 py-3">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />
            <span className="text-sm text-muted-foreground">{t('chat.searching-generating')}</span>
          </div>
        </div>
      )}
    </>
  );
}
