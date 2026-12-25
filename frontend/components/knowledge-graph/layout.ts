import type { GraphEdge, KnowledgeNode } from '@/lib/api/knowledge-graph';

export const NODE_WIDTH = 116;
export const NODE_HEIGHT = 72;
export const CELL_WIDTH = 128;
export const CELL_HEIGHT = 112;

export interface PlacedNode {
  node: KnowledgeNode;
  x: number;
  y: number;
}

/**
 * Layered layout: a topic sits below everything it requires, and a layer that is
 * wider than `perRow` wraps onto more rows. Cells never overlap.
 */
export function layoutGraph(nodes: KnowledgeNode[], edges: GraphEdge[], perRow: number) {
  const parents = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  for (const edge of edges) {
    if (edge.type === 'prerequisite' && parents.has(edge.source)) {
      parents.get(edge.target)?.push(edge.source);
    }
  }

  const depth = new Map<string, number>();
  const depthOf = (id: string, seen: Set<string>): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    // Generated graphs can contain cycles; ignore the edge that closes one.
    if (seen.has(id)) return 0;
    seen.add(id);
    const value = Math.max(0, ...(parents.get(id) ?? []).map((p) => depthOf(p, seen) + 1));
    seen.delete(id);
    depth.set(id, value);
    return value;
  };

  const layers: KnowledgeNode[][] = [];
  for (const node of nodes) {
    const level = depthOf(node.id, new Set());
    (layers[level] ??= []).push(node);
  }

  const placed = new Map<string, PlacedNode>();
  const width = perRow * CELL_WIDTH;
  let row = 0;
  for (const layer of layers.filter(Boolean)) {
    const parentX = (node: KnowledgeNode) => {
      const xs = (parents.get(node.id) ?? []).flatMap((id) => placed.get(id)?.x ?? []);
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : width / 2;
    };
    const ordered = [...layer].sort((a, b) => parentX(a) - parentX(b));
    for (let start = 0; start < ordered.length; start += perRow) {
      const items = ordered.slice(start, start + perRow);
      const offset = (width - items.length * CELL_WIDTH) / 2;
      items.forEach((node, i) => {
        placed.set(node.id, {
          node,
          x: offset + i * CELL_WIDTH + CELL_WIDTH / 2,
          y: row * CELL_HEIGHT + CELL_HEIGHT / 2,
        });
      });
      row += 1;
    }
  }

  return { placed, width, height: row * CELL_HEIGHT };
}
