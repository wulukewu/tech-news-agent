import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DeleteConversationDialog } from '@/components/chat/DeleteConversationDialog';
import { deleteConversation } from '@/lib/api/conversations';
import { toast } from '@/lib/toast';

vi.mock('@/contexts/I18nContext', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('@/lib/api/conversations', () => ({ deleteConversation: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const conversation = { id: 'c1', title: 'Rust' };

function setup() {
  const onDeleted = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <DeleteConversationDialog
      conversation={conversation}
      open
      onOpenChange={onOpenChange}
      onDeleted={onDeleted}
    />
  );
  return { onDeleted, onOpenChange };
}

describe('DeleteConversationDialog', () => {
  beforeEach(() => vi.clearAllMocks());

  it('does nothing until deletion is confirmed', () => {
    const { onDeleted } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'buttons.cancel' }));
    expect(deleteConversation).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('reports the deleted conversation', async () => {
    vi.mocked(deleteConversation).mockResolvedValue();
    const { onDeleted, onOpenChange } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'chat.delete-conversation' }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith('c1'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('keeps the conversation when the request fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(deleteConversation).mockRejectedValue(new Error('500'));
    const { onDeleted } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'chat.delete-conversation' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(onDeleted).not.toHaveBeenCalled();
  });
});
