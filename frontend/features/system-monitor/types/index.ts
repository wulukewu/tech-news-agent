export interface SchedulerIssue {
  type: string;
  /** Fallback English message */
  message: string;
  hours?: number;
  threshold?: number;
  rate?: number;
}

export interface SchedulerStatus {
  isEnabled: boolean;
  lastExecutionTime: Date | null;
  nextExecutionTime: Date | null;
  articlesProcessed: number;
  failedOperations: number;
  totalOperations: number;
  isHealthy: boolean;
  issues?: (string | SchedulerIssue)[];
}

export interface SystemHealth {
  database: {
    connected: boolean;
    responseTime: number; // milliseconds
    lastChecked: Date;
  };
  totalArticles24h: number;
}

export interface SystemStatus {
  scheduler: SchedulerStatus;
  health: SystemHealth;
}

export interface FeedHealth {
  id: string;
  name: string;
  url: string;
  isHealthy: boolean;
  lastFetched: Date | null;
}
