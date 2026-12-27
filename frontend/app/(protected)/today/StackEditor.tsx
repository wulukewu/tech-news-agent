'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/contexts/I18nContext';
import { fetchStackNames } from '@/lib/api/stack';

const COMMON = [
  'Docker',
  'Kubernetes',
  'Proxmox VE',
  'Nginx',
  'PostgreSQL',
  'Python',
  'Node.js',
  'React',
  'Vue',
  'Next.js',
];
const MAX_ITEMS = 20;

interface StackEditorProps {
  initial: string[];
  saving: boolean;
  failed: boolean;
  onSave: (items: string[]) => void;
  onCancel: () => void;
  cancelLabel: string;
}

export function StackEditor({
  initial,
  saving,
  failed,
  onSave,
  onCancel,
  cancelLabel,
}: StackEditorProps) {
  const { t } = useI18n();
  const [items, setItems] = useState(initial);
  const [draft, setDraft] = useState('');
  const { data: names = [] } = useQuery({
    queryKey: ['stack', 'names'],
    queryFn: fetchStackNames,
    staleTime: Infinity,
  });

  const has = (name: string) => items.some((item) => item.toLowerCase() === name.toLowerCase());
  const withDraft = () => {
    // Several at once, e.g. pasted from a list
    const typed = draft
      .split(/[,，、\n]/)
      .map((name) => name.trim())
      .filter((name) => name && !has(name));
    return [...items, ...typed].slice(0, MAX_ITEMS);
  };
  const add = () => {
    setItems(withDraft());
    setDraft('');
  };
  const suggestions = COMMON.filter(
    (name) => !items.some((item) => item.toLowerCase().startsWith(name.toLowerCase()))
  );

  return (
    <div className="space-y-4">
      {items.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {items.map((item) => (
            <li
              key={item}
              className="flex items-center rounded-full border border-primary/50 bg-primary/10 pl-4 text-sm font-medium"
            >
              {item}
              <button
                type="button"
                onClick={() => setItems(items.filter((other) => other !== item))}
                aria-label={t('stack.remove', { name: item })}
                className="flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex max-w-xl gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <Input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          list="stack-names"
          aria-label={t('stack.input-label')}
          placeholder={t('stack.placeholder')}
          disabled={items.length >= MAX_ITEMS}
          className="h-11"
        />
        <datalist id="stack-names">
          {names.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <Button type="submit" variant="outline" className="h-11 shrink-0" disabled={!draft.trim()}>
          <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
          {t('stack.add')}
        </Button>
      </form>
      {suggestions.length > 0 && items.length < MAX_ITEMS && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('stack.common')}>
          {suggestions.map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => setItems([...items, name])}
              className="min-h-11 rounded-full border border-border px-4 text-sm text-muted-foreground transition-colors hover:border-signal/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {name}
            </button>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t('stack.hint')}</p>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {t('stack.save-failed')}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          className="h-11"
          disabled={saving || (withDraft().length === 0 && initial.length === 0)}
          onClick={() => onSave(withDraft())}
        >
          {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          {t('stack.save')}
        </Button>
        <Button variant="ghost" className="h-11" disabled={saving} onClick={onCancel}>
          {cancelLabel}
        </Button>
      </div>
    </div>
  );
}
