'use client';

import React from 'react';
import { useI18n } from '@/contexts/I18nContext';
import { Button } from '@/components/ui/button';
import type { SendFailure } from '../types';
import { Input } from '@/components/ui/input';
import { AlertCircle, Loader2, RotateCcw, Send, X } from 'lucide-react';

export function Composer({
  value,
  onChange,
  onSend,
  sending,
  failed,
  onDismissError,
  inputRef,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  sending: boolean;
  failed: SendFailure | null;
  onDismissError: () => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const { t } = useI18n();
  return (
    <div className="mx-auto w-full max-w-4xl flex-shrink-0 bg-background px-3 pt-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:px-6">
      {failed && (
        <div
          role="alert"
          className="mb-2 flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 pl-3 text-sm text-destructive"
        >
          <AlertCircle className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 py-2">
            {failed.retryMinutes
              ? t('chat.ai-busy', { minutes: failed.retryMinutes })
              : t('chat.send-failed')}
          </span>
          <Button
            type="button"
            variant="ghost"
            onClick={onSend}
            disabled={!value.trim()}
            className="h-11 flex-shrink-0 cursor-pointer gap-1.5 px-2"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            {t('chat.retry')}
          </Button>
          <button
            type="button"
            onClick={onDismissError}
            className="flex h-11 w-11 flex-shrink-0 cursor-pointer items-center justify-center"
            aria-label={t('chat.close-error-aria')}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSend();
        }}
        className="flex items-center gap-2 rounded-2xl border border-input bg-card p-1.5 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/30"
        aria-label={t('chat.qa-form-aria')}
      >
        <label htmlFor="chat-input" className="sr-only">
          {t('chat.qa-input-label')}
        </label>
        <Input
          id="chat-input"
          ref={inputRef}
          value={value}
          maxLength={2000}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            // Enter also confirms IME candidates while typing Chinese
            if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault();
          }}
          placeholder={t('chat.qa-placeholder')}
          readOnly={sending}
          autoComplete="off"
          enterKeyHint="send"
          className="min-w-0 flex-1 border-0 bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
        />
        <Button
          type="submit"
          disabled={sending || !value.trim()}
          aria-label={t('chat.send-question-aria')}
          className="h-11 w-11 flex-shrink-0 cursor-pointer rounded-xl p-0"
        >
          {sending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Send className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>
      </form>
    </div>
  );
}
