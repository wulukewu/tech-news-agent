import { apiClient } from './client';
import type { StackItem } from '@/types/stack';

interface Response<T> {
  success: boolean;
  data: T;
}

/** The technologies the user runs, those needing attention first */
export async function fetchStack(): Promise<StackItem[]> {
  return (await apiClient.get<Response<StackItem[]>>('/api/stack')).data.data;
}

export async function saveStack(items: string[]): Promise<StackItem[]> {
  return (await apiClient.put<Response<StackItem[]>>('/api/stack', { items })).data.data;
}

/** Mark an alert as dealt with, or take that back */
export async function dismissAlert(id: string, dismissed: boolean): Promise<void> {
  await apiClient.post('/api/stack/dismiss', { id, dismissed });
}

/** Names with version data, to suggest while typing */
export async function fetchStackNames(): Promise<string[]> {
  return (await apiClient.get<Response<string[]>>('/api/stack/names')).data.data;
}
