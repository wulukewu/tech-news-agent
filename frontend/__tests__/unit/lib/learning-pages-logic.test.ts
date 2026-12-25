import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/lib/api/client';
import { getPendingRemindersCount } from '@/lib/api/reminders';
import { CELL_HEIGHT, CELL_WIDTH, layoutGraph } from '@/components/knowledge-graph/layout';
import type { KnowledgeNode } from '@/lib/api/knowledge-graph';

vi.mock('@/lib/api/client', () => ({ apiClient: { get: vi.fn() } }));

const reminder = (title: string, status: string) => ({
  status,
  reminder_context: { title },
});

describe('getPendingRemindersCount', () => {
  beforeEach(() => vi.mocked(apiClient.get).mockReset());

  it('counts unread articles once and skips read ones', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        reminders: [reminder('a', 'sent'), reminder('a', 'sent'), reminder('b', 'read')],
      },
    });

    await expect(getPendingRemindersCount()).resolves.toBe(1);
  });
});

describe('layoutGraph', () => {
  const nodes = Array.from({ length: 30 }, (_, i) => ({ id: `n${i}` }) as KnowledgeNode);
  const edge = (source: number, target: number) => ({
    source: `n${source}`,
    target: `n${target}`,
    type: 'prerequisite' as const,
    confidence: 1,
  });

  it('gives every node its own cell and puts prerequisites above', () => {
    const edges = [edge(0, 1), edge(1, 2)];
    const { placed } = layoutGraph(nodes, edges, 3);
    const cells = [...placed.values()];

    for (const a of cells) {
      for (const b of cells) {
        if (a === b) continue;
        expect(Math.abs(a.x - b.x) >= CELL_WIDTH || Math.abs(a.y - b.y) >= CELL_HEIGHT).toBe(true);
      }
    }
    expect(placed.get('n0')!.y).toBeLessThan(placed.get('n1')!.y);
    expect(placed.get('n1')!.y).toBeLessThan(placed.get('n2')!.y);
  });

  it('places every node even when prerequisites form a cycle', () => {
    expect(layoutGraph(nodes, [edge(0, 1), edge(1, 0)], 3).placed.size).toBe(30);
  });
});
