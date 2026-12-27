import { isAxiosError } from 'axios';
import { apiClient } from './client';
import type { Topic } from '@/lib/utils/topics';

export const kinds = ['interest', 'focus', 'watch', 'open_source', 'background', 'avoid'] as const;
export type Kind = (typeof kinds)[number];
export type Instruction = { kind: Kind; term: string } | { kind: 'topic'; term: Topic };
export type Memory = Instruction & {
  id: string;
  origin: 'web' | 'chat' | 'import';
  expires_at: string | null;
};
export type Reaction = 'more' | 'less' | 'skip';
export function isDiscoveryConflict(error: unknown) {
  return isAxiosError(error) && error.response?.status === 409;
}

export interface Discovery {
  memories: Memory[];
  feedback: { article_id: string; title: string; category: string; reaction: Reaction }[];
  learning_enabled: boolean;
}

export async function fetchDiscovery(): Promise<Discovery> {
  return (await apiClient.get<{ data: Discovery }>('/api/discovery')).data.data;
}

export async function remember(items: Instruction[], origin: 'web' | 'import' = 'web') {
  await apiClient.post('/api/discovery/memories', { items, origin });
}

export async function forget(id: string) {
  await apiClient.delete(`/api/discovery/memories/${id}`);
}

export async function reactToArticle(id: string, reaction: Reaction | null) {
  await apiClient.put(`/api/discovery/feedback/${id}`, { reaction });
}
