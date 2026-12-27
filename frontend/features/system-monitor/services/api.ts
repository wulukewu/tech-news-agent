import { apiClient } from '@/lib/api/client';
import type { SystemStatus, SchedulerStatus, SystemHealth, FeedHealth } from '../types';

interface SchedulerStatusResponse {
  last_execution_time: string | null;
  next_execution_time: string | null;
  is_enabled: boolean;
  articles_processed: number;
  failed_operations: number;
  total_operations: number;
  is_healthy: boolean;
  issues: string[];
}

interface HealthResponse {
  database: { connected: boolean; response_time: number; last_checked: string };
}

interface FeedResponse {
  id: string;
  name: string;
  url: string;
  health_status: string;
  last_updated: string | null;
}

export async function getSchedulerStatus(): Promise<SchedulerStatus> {
  const response = await apiClient.get<{ data: SchedulerStatusResponse }>('/api/scheduler/status');
  const data = response.data.data;

  return {
    isEnabled: data.is_enabled,
    lastExecutionTime: data.last_execution_time ? new Date(data.last_execution_time) : null,
    nextExecutionTime: data.next_execution_time ? new Date(data.next_execution_time) : null,
    articlesProcessed: data.articles_processed,
    failedOperations: data.failed_operations,
    totalOperations: data.total_operations,
    isHealthy: data.is_healthy,
    issues: data.issues || [],
  };
}

export async function triggerManualFetch(): Promise<void> {
  await apiClient.post('/api/scheduler/trigger', {});
}

export async function getSystemHealth(): Promise<SystemHealth> {
  const [health, statistics] = await Promise.all([
    apiClient.get<{ data: HealthResponse }>('/api/system/health'),
    apiClient.get<{ data: { total_articles_24h: number } }>('/api/system/statistics'),
  ]);
  const { database } = health.data.data;

  return {
    database: {
      connected: database.connected,
      responseTime: database.response_time,
      lastChecked: new Date(database.last_checked),
    },
    totalArticles24h: statistics.data.data.total_articles_24h,
  };
}

export async function getSystemStatus(): Promise<SystemStatus> {
  const [scheduler, health] = await Promise.all([getSchedulerStatus(), getSystemHealth()]);
  return { scheduler, health };
}

export async function getFeedHealth(): Promise<FeedHealth[]> {
  const response = await apiClient.get<{ data: FeedResponse[] }>('/api/feeds', { timeout: 60000 });
  return response.data.data.map((feed) => ({
    id: feed.id,
    name: feed.name,
    url: feed.url,
    isHealthy: feed.health_status === 'healthy',
    lastFetched: feed.last_updated ? new Date(feed.last_updated) : null,
  }));
}
