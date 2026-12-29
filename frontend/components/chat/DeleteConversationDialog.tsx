'use client';

import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/contexts/I18nContext';
import { useReadingSession } from '@/contexts/ReadingSession';
import { deleteConversation } from '@/lib/api/conversations';
import { toast } from '@/lib/toast';

interface DeleteConversationDialogProps {
  conversation: { id: string; title: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: (id: string) => void;
}

export function DeleteConversationDialog({
  conversation,
  open,
  onOpenChange,
  onDeleted,
}: DeleteConversationDialogProps) {
  const { t } = useI18n();
  const { forgetConversation } = useReadingSession();
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await deleteConversation(conversation.id);
      forgetConversation(conversation.id);
      onOpenChange(false);
      onDeleted(conversation.id);
      toast.success(t('chat.deleted'));
    } catch (error) {
      console.error('Failed to delete conversation:', error);
      toast.error(t('chat.delete-failed'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={(next) => !deleting && onOpenChange(next)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words">
            {t('chat.delete-title', { title: conversation.title })}
          </AlertDialogTitle>
          <AlertDialogDescription>{t('chat.delete-desc')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>{t('buttons.cancel')}</AlertDialogCancel>
          <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
            {t('chat.delete-conversation')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
