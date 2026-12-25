import { apiClient } from './client';

export interface ReminderSettings {
  reminder_enabled: boolean;
  reminder_on_add: boolean;
  reminder_on_rate: boolean;
  reminder_cooldown_hours: number;
}

// Intelligent reminders
export interface IntelligentReminder {
  id: string;
  reminder_type: 'article_relation' | 'personalized_article' | 'version_update' | 'learning_path';
  reminder_context: {
    title: string;
    description: string;
    related_articles?: Array<{
      title: string;
      url?: string;
      summary?: string;
      relationship?: string;
      confidence?: number;
    }>;
    version_info?: {
      technology: string;
      old_version: string;
      new_version: string;
      version_type: string;
      breaking_changes: boolean;
      impact_level: string;
    };
    reading_time_estimate?: number;
    priority_score: number;
    action_url?: string;
  };
  sent_at: string;
  channel: 'discord' | 'web' | 'email';
  status: 'sent' | 'delivered' | 'read' | 'clicked' | 'dismissed' | 'failed';
  response_time?: number;
  effectiveness_score?: number;
}

// Intelligent Reminder API functions
export async function getPendingReminders(status?: string): Promise<IntelligentReminder[]> {
  const params = status ? `?status=${status}` : '';
  const r = await apiClient.get<{ reminders: IntelligentReminder[] }>(
    `/api/intelligent-reminders/pending${params}`
  );
  return r.data.reminders || [];
}

export async function markReminderAsRead(reminderId: string): Promise<void> {
  await apiClient.post(`/api/intelligent-reminders/${reminderId}/read`);
}

export async function markReminderAsUnread(reminderId: string): Promise<void> {
  await apiClient.post(`/api/intelligent-reminders/${reminderId}/unread`);
}

export async function dismissReminder(reminderId: string): Promise<void> {
  await apiClient.post(`/api/intelligent-reminders/${reminderId}/dismiss`);
}

export async function batchOperation(
  reminderIds: string[],
  action: 'read' | 'dismiss'
): Promise<{ message: string; count: number }> {
  const r = await apiClient.post<{ message: string; count: number }>(
    '/api/intelligent-reminders/batch',
    {
      reminder_ids: reminderIds,
      action,
    }
  );
  return r.data;
}

/** Unread reminders, counting repeats of the same article once. */
export async function getPendingRemindersCount(): Promise<number> {
  try {
    const reminders = await getPendingReminders();
    return new Set(
      reminders.filter((r) => r.status !== 'read').map((r) => r.reminder_context.title)
    ).size;
  } catch {
    return 0;
  }
}

export async function getReminderSettings(): Promise<ReminderSettings> {
  const r = await apiClient.get<ReminderSettings>('/api/reminders/settings');
  return r.data;
}

export async function updateReminderSettings(
  settings: ReminderSettings
): Promise<ReminderSettings> {
  const r = await apiClient.put<ReminderSettings>('/api/reminders/settings', settings);
  return r.data;
}
