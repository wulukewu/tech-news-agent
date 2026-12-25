'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { select, zoom as d3Zoom, zoomIdentity, type ZoomBehavior } from 'd3';
import { CheckCircle2, CircleDot, Lock, Maximize, Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/contexts/I18nContext';
import { cn } from '@/lib/utils';
import type { KnowledgeNode, GraphEdge } from '@/lib/api/knowledge-graph';
import { CELL_WIDTH, NODE_HEIGHT, NODE_WIDTH, layoutGraph } from './layout';

interface GraphVisualizationProps {
  nodes: KnowledgeNode[];
  edges: GraphEdge[];
  selectedId: string | null;
  onNodeClick: (node: KnowledgeNode) => void;
}

const STATUS_CLASS: Record<KnowledgeNode['status'], string> = {
  completed: 'border-green-600 bg-green-50 dark:bg-green-950',
  in_progress: 'border-amber-500 bg-amber-50 dark:bg-amber-950',
  not_started: 'border-border bg-card',
};

export function GraphVisualization({
  nodes,
  edges,
  selectedId,
  onNodeClick,
}: GraphVisualizationProps) {
  const { t } = useI18n();
  const viewportRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef<ZoomBehavior<HTMLDivElement, unknown> | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [transform, setTransform] = useState({ x: 0, y: 0, k: 1 });

  const perRow = Math.min(6, Math.max(3, Math.floor(size.width / CELL_WIDTH)));
  const { placed, width, height } = useMemo(
    () => layoutGraph(nodes, edges, perRow),
    [nodes, edges, perRow]
  );

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const behavior = d3Zoom<HTMLDivElement, unknown>()
      .scaleExtent([0.4, 2.5])
      .on('zoom', (event) => setTransform(event.transform));
    zoomRef.current = behavior;
    select(element).call(behavior).on('dblclick.zoom', null);
  }, []);

  // Fill the width while labels stay readable; taller graphs are panned.
  const fit = useCallback(() => {
    if (!viewportRef.current || !zoomRef.current || !size.width) return;
    const k = Math.min(1, size.width / width);
    const x = (size.width - width * k) / 2;
    select(viewportRef.current).call(
      zoomRef.current.transform,
      zoomIdentity.translate(x, 8).scale(k)
    );
  }, [size.width, width]);

  useEffect(() => {
    fit();
  }, [fit]);

  const zoomBy = (factor: number) => {
    if (viewportRef.current && zoomRef.current) {
      select(viewportRef.current).call(zoomRef.current.scaleBy, factor);
    }
  };

  return (
    <div className="relative h-full w-full">
      <div
        ref={viewportRef}
        className="h-full w-full touch-none overflow-hidden cursor-grab active:cursor-grabbing"
        role="group"
        aria-label={t('knowledge-graph.graph-label')}
      >
        <div
          className="relative origin-top-left"
          style={{
            width,
            height,
            transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.k})`,
          }}
        >
          <svg width={width} height={height} className="absolute inset-0" aria-hidden="true">
            {edges.map((edge) => {
              const from = placed.get(edge.source);
              const to = placed.get(edge.target);
              if (!from || !to) return null;
              const active = edge.source === selectedId || edge.target === selectedId;
              const y1 = from.y + NODE_HEIGHT / 2;
              const y2 = to.y - NODE_HEIGHT / 2;
              const middle = (y1 + y2) / 2;
              return (
                <path
                  key={`${edge.source}-${edge.target}`}
                  d={`M${from.x},${y1} C${from.x},${middle} ${to.x},${middle} ${to.x},${y2}`}
                  fill="none"
                  className={active ? 'stroke-primary' : 'stroke-muted-foreground/30'}
                  strokeWidth={active ? 2 : 1.5}
                  strokeDasharray={edge.type === 'prerequisite' ? undefined : '4 4'}
                />
              );
            })}
          </svg>
          {[...placed.values()].map(({ node, x, y }) => {
            const locked = !node.is_unlocked && node.status === 'not_started';
            const state = locked
              ? t('knowledge-graph.locked')
              : t(`knowledge-graph.${node.status.replace('_', '-') as 'not-started'}`);
            return (
              <button
                key={node.id}
                type="button"
                onClick={() => onNodeClick(node)}
                aria-label={`${node.display_name} (${state})`}
                aria-pressed={node.id === selectedId}
                className={cn(
                  'absolute flex flex-col items-center justify-center gap-0.5 rounded-lg border-2 px-1.5 text-center shadow-sm',
                  STATUS_CLASS[node.status],
                  locked && 'border-dashed text-muted-foreground',
                  node.id === selectedId && 'ring-2 ring-primary ring-offset-2'
                )}
                style={{
                  left: x - NODE_WIDTH / 2,
                  top: y - NODE_HEIGHT / 2,
                  width: NODE_WIDTH,
                  height: NODE_HEIGHT,
                }}
              >
                {locked && <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />}
                {node.status === 'completed' && (
                  <CheckCircle2 className="h-3 w-3 shrink-0 text-green-600" aria-hidden="true" />
                )}
                {node.status === 'in_progress' && (
                  <CircleDot className="h-3 w-3 shrink-0 text-amber-600" aria-hidden="true" />
                )}
                <span className="line-clamp-3 text-xs font-medium leading-tight break-words">
                  {node.display_name}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="absolute bottom-2 right-2 flex gap-1">
        {[
          { label: t('knowledge-graph.zoom-in'), Icon: Plus, run: () => zoomBy(1.3) },
          { label: t('knowledge-graph.zoom-out'), Icon: Minus, run: () => zoomBy(1 / 1.3) },
          { label: t('knowledge-graph.zoom-reset'), Icon: Maximize, run: fit },
        ].map(({ label, Icon, run }) => (
          <Button
            key={label}
            variant="secondary"
            size="icon"
            className="h-11 w-11 shadow-md"
            onClick={run}
            aria-label={label}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
          </Button>
        ))}
      </div>
    </div>
  );
}
