import type {
  DomainEdge,
  DomainGraph,
  DomainGraphLayoutMeta,
  DomainNode,
  LayoutDirection,
  LayoutPreferences
} from "../domain/domain-graph";
import { mergeLayoutPreferences, getSessionLayoutOverride } from "./graph-layout-prefs";

export type { LayoutDirection, LayoutStrategy, DomainGraphLayoutMeta, LayoutPreferences } from "../domain/domain-graph";

export type LayoutMode =
  | "hierarchical"
  | "hierarchical-cycle-broken"
  | "cyclic-ring"
  | "role-rank";

export interface GraphLayoutResult {
  readonly positions: Map<string, { x: number; y: number }>;
  readonly layer: Map<string, number>;
  readonly mode: LayoutMode;
  readonly preferences: LayoutPreferences;
  readonly layoutEdgesRemoved: readonly string[];
}

const LAYOUT_ORIGIN_X = 48;
const LAYOUT_ORIGIN_Y = 48;
const RANK_GAP_TB = 72;
const RANK_GAP_LR = 80;
const NODE_GAP_TB = 56;
const NODE_GAP_LR = 48;

const NODE_ROLE_RANK: Record<string, number> = {
  external: 0,
  client: 0,
  gateway: 1,
  load_balancer: 1,
  service: 2,
  worker: 3,
  component: 3,
  queue: 4,
  cache: 4,
  storage: 5,
  database: 5,
  system: 2
};

const DEFAULT_ROLE_RANK = 3;

const EDGE_FLOW_WEIGHT: Record<string, number> = {
  calls: 10,
  depends_on: 9,
  consumes: 8,
  stores_in: 7,
  publishes: 6
};

export function nodeRoleRank(node: DomainNode | undefined): number {
  if (!node) return DEFAULT_ROLE_RANK;
  const t = node.data.nodeType ?? "service";
  return NODE_ROLE_RANK[t] ?? DEFAULT_ROLE_RANK;
}

export function layoutEdgeFlowScore(edge: DomainEdge, nodesById: ReadonlyMap<string, DomainNode>): number {
  const et = edge.data?.edgeType ?? "calls";
  const base = EDGE_FLOW_WEIGHT[et] ?? 5;
  const rs = nodeRoleRank(nodesById.get(edge.source));
  const rt = nodeRoleRank(nodesById.get(edge.target));
  return base * 100 + (rt - rs) * 40;
}

export function validEdgesForLayout(graph: DomainGraph): DomainEdge[] {
  const idSet = new Set(graph.nodes.map((n) => n.id));
  return graph.edges.filter((e) => idSet.has(e.source) && idSet.has(e.target) && e.source !== e.target);
}

export function reciprocalEdgePairs(edges: readonly DomainEdge[]): string[] {
  const forward = new Set(edges.map((e) => `${e.source}\t${e.target}`));
  const pairs: string[] = [];
  const seen = new Set<string>();
  for (const e of edges) {
    if (!forward.has(`${e.target}\t${e.source}`)) continue;
    const key = [e.source, e.target].sort().join(" ↔ ");
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push(key);
  }
  return pairs;
}

export function topologicalOrderIds(
  nodes: readonly DomainNode[],
  edges: readonly DomainEdge[]
): string[] | null {
  const inDeg = new Map<string, number>();
  const succ = new Map<string, string[]>();
  for (const n of nodes) {
    inDeg.set(n.id, 0);
    succ.set(n.id, []);
  }
  for (const e of edges) {
    inDeg.set(e.target, (inDeg.get(e.target) ?? 0) + 1);
    succ.get(e.source)!.push(e.target);
  }
  const q = nodes.filter((n) => (inDeg.get(n.id) ?? 0) === 0).map((n) => n.id);
  q.sort((a, b) => a.localeCompare(b));
  const out: string[] = [];
  const inDegMut = new Map(inDeg);
  while (q.length > 0) {
    const u = q.shift()!;
    out.push(u);
    for (const v of succ.get(u) ?? []) {
      const d = (inDegMut.get(v) ?? 0) - 1;
      inDegMut.set(v, d);
      if (d === 0) q.push(v);
    }
    q.sort((a, b) => a.localeCompare(b));
  }
  if (out.length !== nodes.length) return null;
  return out;
}

/** Tarjan SCCs — largest nontrivial component signals a holistic cyclic design. */
export function stronglyConnectedComponents(
  nodes: readonly DomainNode[],
  edges: readonly DomainEdge[]
): string[][] {
  const ids = nodes.map((n) => n.id);
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  let ti = 0;

  const adj = new Map<string, string[]>();
  for (const id of ids) adj.set(id, []);
  for (const e of edges) {
    adj.get(e.source)?.push(e.target);
  }

  const strongConnect = (v: string) => {
    index.set(v, ti);
    low.set(v, ti);
    ti++;
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!index.has(w)) {
        strongConnect(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, index.get(w)!));
      }
    }
    if (low.get(v) === index.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      out.push(comp);
    }
  };

  for (const id of [...ids].sort((a, b) => a.localeCompare(b))) {
    if (!index.has(id)) strongConnect(id);
  }
  return out;
}

export function edgesForLayoutRanking(
  nodes: readonly DomainNode[],
  edges: readonly DomainEdge[]
): { readonly edges: DomainEdge[]; readonly removed: readonly string[] } {
  const nodesById = new Map(nodes.map((n) => [n.id, n]));
  const sorted = [...edges].sort((a, b) => a.id.localeCompare(b.id));
  const kept: DomainEdge[] = [];
  const removed: string[] = [];
  const forward = new Set<string>();

  for (const e of sorted) {
    const key = `${e.source}\t${e.target}`;
    const rev = `${e.target}\t${e.source}`;
    if (forward.has(rev)) {
      const idx = kept.findIndex((k) => k.source === e.target && k.target === e.source);
      const existing = kept[idx]!;
      if (layoutEdgeFlowScore(e, nodesById) > layoutEdgeFlowScore(existing, nodesById)) {
        kept[idx] = e;
        forward.delete(rev);
        forward.add(key);
        removed.push(`${existing.source}→${existing.target}`);
      } else {
        removed.push(`${e.source}→${e.target}`);
      }
      continue;
    }
    kept.push(e);
    forward.add(key);
  }

  let acyclic = topologicalOrderIds(nodes, kept);
  while (acyclic === null && kept.length > 0) {
    let dropIdx = 0;
    let dropScore = Number.POSITIVE_INFINITY;
    for (let i = 0; i < kept.length; i++) {
      const s = layoutEdgeFlowScore(kept[i]!, nodesById);
      if (s < dropScore) {
        dropScore = s;
        dropIdx = i;
      }
    }
    const dropped = kept[dropIdx]!;
    removed.push(`${dropped.source}→${dropped.target}`);
    kept.splice(dropIdx, 1);
    acyclic = topologicalOrderIds(nodes, kept);
  }

  return { edges: kept, removed };
}

export function assignLayersFromEdges(
  nodes: readonly DomainNode[],
  edges: readonly DomainEdge[]
): Map<string, number> {
  const preds = new Map<string, string[]>();
  for (const n of nodes) preds.set(n.id, []);
  for (const e of edges) preds.get(e.target)!.push(e.source);
  const topo = topologicalOrderIds(nodes, edges);
  const layer = new Map<string, number>();
  if (!topo) {
    for (const n of nodes) layer.set(n.id, nodeRoleRank(n));
    return layer;
  }
  for (const id of topo) {
    const node = nodes.find((n) => n.id === id)!;
    let L = nodeRoleRank(node);
    for (const p of preds.get(id) ?? []) L = Math.max(L, (layer.get(p) ?? 0) + 1);
    layer.set(id, L);
  }
  return layer;
}

export function applyRoleRanksForDisconnected(nodes: readonly DomainNode[], layer: Map<string, number>): void {
  for (const n of nodes) {
    const role = nodeRoleRank(n);
    const cur = layer.get(n.id);
    if (cur === undefined) layer.set(n.id, role);
    else layer.set(n.id, Math.max(cur, role));
  }
}

function groupByLayer(nodes: readonly DomainNode[], layer: ReadonlyMap<string, number>): Map<number, DomainNode[]> {
  const byLayer = new Map<number, DomainNode[]>();
  for (const n of nodes) {
    const L = layer.get(n.id) ?? 0;
    if (!byLayer.has(L)) byLayer.set(L, []);
    byLayer.get(L)!.push(n);
  }
  for (const [, row] of byLayer) {
    row.sort((a, b) => a.id.localeCompare(b.id));
  }
  return byLayer;
}

function primaryCenter(
  id: string,
  order: readonly DomainNode[],
  sizes: ReadonlyMap<string, { w: number; h: number }>,
  direction: LayoutDirection
): number {
  const i = order.findIndex((n) => n.id === id);
  if (i < 0) return 0;
  const gap = direction === "TB" ? NODE_GAP_TB : NODE_GAP_LR;
  if (direction === "TB") {
    let x = 0;
    for (let j = 0; j < i; j++) x += (sizes.get(order[j]!.id)?.w ?? 200) + gap;
    return x + (sizes.get(id)?.w ?? 200) / 2;
  }
  let y = 0;
  for (let j = 0; j < i; j++) y += (sizes.get(order[j]!.id)?.h ?? 88) + gap;
  return y + (sizes.get(id)?.h ?? 88) / 2;
}

/** Barycenter ordering within ranks (Sugiyama). */
export function orderNodesWithinLayers(
  nodes: readonly DomainNode[],
  layer: ReadonlyMap<string, number>,
  edges: readonly DomainEdge[],
  sizes: ReadonlyMap<string, { w: number; h: number }>,
  direction: LayoutDirection
): Map<number, DomainNode[]> {
  const maxL = Math.max(0, ...nodes.map((n) => layer.get(n.id) ?? 0));
  const byLayer = groupByLayer(nodes, layer);

  const preds = new Map<string, string[]>();
  const succs = new Map<string, string[]>();
  for (const n of nodes) {
    preds.set(n.id, []);
    succs.set(n.id, []);
  }
  for (const e of edges) {
    preds.get(e.target)!.push(e.source);
    succs.get(e.source)!.push(e.target);
  }

  const sortLayer = (L: number, usePreds: boolean) => {
    const row = byLayer.get(L);
    if (!row || row.length <= 1) return;
    const neighborLayer = usePreds ? L - 1 : L + 1;
    const neighborOrder = byLayer.get(neighborLayer);
    if (!neighborOrder?.length) {
      row.sort((a, b) => a.id.localeCompare(b.id));
      return;
    }
    row.sort((a, b) => {
      const na = (usePreds ? preds : succs).get(a.id) ?? [];
      const nb = (usePreds ? preds : succs).get(b.id) ?? [];
      const ma =
        na.length === 0
          ? primaryCenter(a.id, row, sizes, direction)
          : na.reduce((s, id) => s + primaryCenter(id, neighborOrder, sizes, direction), 0) / na.length;
      const mb =
        nb.length === 0
          ? primaryCenter(b.id, row, sizes, direction)
          : nb.reduce((s, id) => s + primaryCenter(id, neighborOrder, sizes, direction), 0) / nb.length;
      if (ma !== mb) return ma - mb;
      return a.id.localeCompare(b.id);
    });
  };

  for (let pass = 0; pass < 4; pass++) {
    for (let L = 1; L <= maxL; L++) sortLayer(L, true);
    for (let L = maxL - 1; L >= 0; L--) sortLayer(L, false);
  }
  return byLayer;
}

function layoutHierarchical(
  byLayer: ReadonlyMap<number, DomainNode[]>,
  sizes: ReadonlyMap<string, { w: number; h: number }>,
  direction: LayoutDirection
): Map<string, { x: number; y: number }> {
  const layers = [...byLayer.keys()].sort((a, b) => a - b);
  const positions = new Map<string, { x: number; y: number }>();

  if (direction === "TB") {
    let maxRowWidth = 1;
    const rows: { row: DomainNode[]; totalW: number; maxH: number }[] = [];
    for (const L of layers) {
      const row = byLayer.get(L) ?? [];
      const totalW =
        row.reduce((s, n) => s + (sizes.get(n.id)?.w ?? 200), 0) + (row.length - 1) * NODE_GAP_TB;
      const maxH = Math.max(...row.map((n) => sizes.get(n.id)?.h ?? 88));
      maxRowWidth = Math.max(maxRowWidth, totalW);
      rows.push({ row, totalW, maxH });
    }
    let y = LAYOUT_ORIGIN_Y;
    for (const { totalW, maxH, row } of rows) {
      let x = LAYOUT_ORIGIN_X + (maxRowWidth - totalW) / 2;
      for (const n of row) {
        positions.set(n.id, { x, y });
        x += (sizes.get(n.id)?.w ?? 200) + NODE_GAP_TB;
      }
      y += maxH + RANK_GAP_TB;
    }
    return positions;
  }

  let maxColHeight = 1;
  const cols: { row: DomainNode[]; totalH: number; maxW: number }[] = [];
  for (const L of layers) {
    const row = byLayer.get(L) ?? [];
    const totalH =
      row.reduce((s, n) => s + (sizes.get(n.id)?.h ?? 88), 0) + (row.length - 1) * NODE_GAP_LR;
    const maxW = Math.max(...row.map((n) => sizes.get(n.id)?.w ?? 200));
    maxColHeight = Math.max(maxColHeight, totalH);
    cols.push({ row, totalH, maxW });
  }
  let x = LAYOUT_ORIGIN_X;
  for (const { totalH, maxW, row } of cols) {
    let y = LAYOUT_ORIGIN_Y + (maxColHeight - totalH) / 2;
    for (const n of row) {
      positions.set(n.id, { x, y });
      y += (sizes.get(n.id)?.h ?? 88) + NODE_GAP_LR;
    }
    x += maxW + RANK_GAP_LR;
  }
  return positions;
}

function buildUndirectedAdj(nodes: readonly DomainNode[], edges: readonly DomainEdge[]): Map<string, string[]> {
  const adj = new Map<string, string[]>();
  for (const n of nodes) adj.set(n.id, []);
  for (const e of edges) {
    adj.get(e.source)?.push(e.target);
    adj.get(e.target)?.push(e.source);
  }
  for (const [, list] of adj) list.sort((a, b) => a.localeCompare(b));
  return adj;
}

/** Walk the graph to order nodes on a ring (holistic / cyclic designs). */
export function orderNodesOnRing(nodes: readonly DomainNode[], edges: readonly DomainEdge[]): string[] {
  if (nodes.length === 0) return [];
  const adj = buildUndirectedAdj(nodes, edges);
  const sorted = [...nodes].sort((a, b) => {
    const dr = nodeRoleRank(a) - nodeRoleRank(b);
    return dr !== 0 ? dr : a.id.localeCompare(b.id);
  });
  const start = sorted[0]!;
  const order: string[] = [start.id];
  const used = new Set<string>([start.id]);

  while (order.length < nodes.length) {
    const last = order[order.length - 1]!;
    const candidates = (adj.get(last) ?? []).filter((id) => !used.has(id));
    candidates.sort((a, b) => {
      const na = nodes.find((n) => n.id === a)!;
      const nb = nodes.find((n) => n.id === b)!;
      const dr = nodeRoleRank(na) - nodeRoleRank(nb);
      return dr !== 0 ? dr : a.localeCompare(b);
    });
    if (candidates.length > 0) {
      const next = candidates[0]!;
      order.push(next);
      used.add(next);
      continue;
    }
    const next = sorted.find((n) => !used.has(n.id));
    if (!next) break;
    order.push(next.id);
    used.add(next.id);
  }
  return order;
}

function layoutCyclicRing(
  nodes: readonly DomainNode[],
  edges: readonly DomainEdge[],
  sizes: ReadonlyMap<string, { w: number; h: number }>
): { positions: Map<string, { x: number; y: number }>; layer: Map<string, number> } {
  const order = orderNodesOnRing(nodes, edges);
  const n = order.length;
  const positions = new Map<string, { x: number; y: number }>();
  const layer = new Map<string, number>();
  if (n === 0) return { positions, layer };
  if (n === 1) {
    positions.set(order[0]!, { x: LAYOUT_ORIGIN_X, y: LAYOUT_ORIGIN_Y });
    layer.set(order[0]!, 0);
    return { positions, layer };
  }

  const maxW = Math.max(...order.map((id) => sizes.get(id)?.w ?? 200));
  const maxH = Math.max(...order.map((id) => sizes.get(id)?.h ?? 88));
  const perimeter = order.reduce((s, id) => s + Math.max(sizes.get(id)?.w ?? 200, sizes.get(id)?.h ?? 88), 0);
  const radius = Math.max(160, perimeter / (2 * Math.PI) + 48);
  const cx = LAYOUT_ORIGIN_X + radius + maxW / 2;
  const cy = LAYOUT_ORIGIN_Y + radius + maxH / 2;

  order.forEach((id, i) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / n;
    const w = sizes.get(id)?.w ?? 200;
    const h = sizes.get(id)?.h ?? 88;
    positions.set(id, {
      x: cx + radius * Math.cos(angle) - w / 2,
      y: cy + radius * Math.sin(angle) - h / 2
    });
    layer.set(id, i);
  });
  return { positions, layer };
}

/**
 * Canonical signature of graph structure — when this changes, the canvas should fully re-layout.
 */
export function graphStructureSignature(graph: DomainGraph): string {
  const nodes = [...graph.nodes]
    .map((n) => `${n.id}\t${n.data.nodeType ?? ""}\t${n.parentId ?? ""}`)
    .sort();
  const edges = [...graph.edges]
    .map((e) => `${e.source}\t${e.target}\t${e.data?.edgeType ?? ""}`)
    .sort();
  return `n:${nodes.join("|")}|e:${edges.join("|")}`;
}

/** Pick LR vs TB and hierarchical vs cyclic from shape — re-evaluated on every graph update. */
export function inferLayoutPreferences(
  nodes: readonly DomainNode[],
  edges: readonly DomainEdge[]
): LayoutPreferences {
  if (nodes.length === 0) {
    return { direction: "LR", strategy: "role-rank" };
  }
  if (edges.length === 0) {
    return { direction: "LR", strategy: "role-rank" };
  }

  const nodeCount = nodes.length;
  const reciprocals = reciprocalEdgePairs(edges);
  const sccs = stronglyConnectedComponents(nodes, edges);
  const largest = sccs.reduce((a, b) => (b.length > a.length ? b : a), [] as string[]);
  const dag = topologicalOrderIds(nodes, edges) !== null;

  const holisticCycle =
    !dag &&
    (largest.length >= 3 ||
      reciprocals.length >= 2 ||
      (nodeCount >= 5 && largest.length / nodeCount >= 0.4));

  if (holisticCycle) {
    return { direction: "LR", strategy: "cyclic" };
  }

  const { edges: rankingEdges } = edgesForLayoutRanking(nodes, edges);
  let layer = assignLayersFromEdges(nodes, rankingEdges);
  applyRoleRanksForDisconnected(nodes, layer);
  const byLayer = groupByLayer(nodes, layer);
  const rankCount = byLayer.size;
  let maxRankSize = 0;
  for (const row of byLayer.values()) maxRankSize = Math.max(maxRankSize, row.length);

  // Deep chains → LR; wide tiers or large diagrams → TB (re-chosen as the graph grows).
  let direction: LayoutDirection =
    rankCount > maxRankSize + 1 || (rankCount >= 3 && maxRankSize <= 2) ? "LR" : "TB";

  if (nodeCount >= 12 && maxRankSize >= 4) direction = "TB";
  else if (nodeCount >= 8 && rankCount >= 6 && maxRankSize <= 3) direction = "LR";
  else if (nodeCount <= 4 && rankCount <= 4) direction = "LR";

  return { direction, strategy: "hierarchical" };
}

function devSessionLayoutOverride(): ReturnType<typeof getSessionLayoutOverride> {
  try {
    return import.meta.env.DEV ? getSessionLayoutOverride() : null;
  } catch {
    return null;
  }
}

function graphMeta(graph: DomainGraph): DomainGraphLayoutMeta | undefined {
  const g = graph as DomainGraph & { meta?: DomainGraphLayoutMeta };
  return g.meta;
}

const MIN_NODE_W = 200;
const MIN_NODE_H = 88;

function computeFlatGraphLayout(
  nodes: readonly DomainNode[],
  edges: readonly DomainEdge[],
  sizes: ReadonlyMap<string, { w: number; h: number }>,
  preferences: LayoutPreferences
): { positions: Map<string, { x: number; y: number }>; layer: Map<string, number>; mode: LayoutMode; layoutEdgesRemoved: readonly string[] } {
  if (nodes.length === 0) {
    return {
      positions: new Map(),
      layer: new Map(),
      mode: "role-rank",
      layoutEdgesRemoved: []
    };
  }

  const allEdges = edges.filter((e) => nodes.some((n) => n.id === e.source) && nodes.some((n) => n.id === e.target) && e.source !== e.target);

  if (preferences.strategy === "cyclic" && allEdges.length > 0) {
    const { positions, layer } = layoutCyclicRing(nodes, allEdges, sizes);
    return {
      positions,
      layer,
      mode: "cyclic-ring",
      layoutEdgesRemoved: []
    };
  }

  if (allEdges.length === 0 || preferences.strategy === "role-rank") {
    const layer = new Map(nodes.map((n) => [n.id, nodeRoleRank(n)]));
    const byLayer = orderNodesWithinLayers(nodes, layer, [], sizes, preferences.direction);
    return {
      positions: layoutHierarchical(byLayer, sizes, preferences.direction),
      layer,
      mode: "role-rank",
      layoutEdgesRemoved: []
    };
  }

  const { edges: rankingEdges, removed } = edgesForLayoutRanking(nodes, allEdges);
  let layer = assignLayersFromEdges(nodes, rankingEdges);
  applyRoleRanksForDisconnected(nodes, layer);
  const byLayer = orderNodesWithinLayers(
    nodes,
    layer,
    rankingEdges,
    sizes,
    preferences.direction
  );
  return {
    positions: layoutHierarchical(byLayer, sizes, preferences.direction),
    layer,
    mode: removed.length > 0 ? "hierarchical-cycle-broken" : "hierarchical",
    layoutEdgesRemoved: removed
  };
}

export function computeGraphLayout(
  graph: DomainGraph,
  sizes: ReadonlyMap<string, { w: number; h: number }>
): GraphLayoutResult {
  const inferred = inferLayoutPreferences(graph.nodes, validEdgesForLayout(graph));
  const preferences = mergeLayoutPreferences(inferred, graphMeta(graph), devSessionLayoutOverride());

  if (graph.nodes.length === 0) {
    return {
      positions: new Map(),
      layer: new Map(),
      mode: "role-rank",
      preferences,
      layoutEdgesRemoved: []
    };
  }

  // 1. Build parent/child relationship structures
  const childMap = new Map<string, DomainNode[]>();
  const parentMap = new Map<string, string>();
  for (const n of graph.nodes) {
    if (n.parentId) {
      parentMap.set(n.id, n.parentId);
      if (!childMap.has(n.parentId)) {
        childMap.set(n.parentId, []);
      }
      childMap.get(n.parentId)!.push(n);
    }
  }

  // Find all top-level roots (nodes with no parent or whose parent is not in the graph nodes list)
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  const roots = graph.nodes.filter((n) => !n.parentId || !nodeIds.has(n.parentId));

  // Mutate sizes map in-place (casted to Map) so caller gets the calculated sizes of parents
  const mutableSizes = sizes as Map<string, { w: number; h: number }>;

  // Helper to find ancestor at level L
  const findAncestorAtLevel = (nodeId: string, levelNodeSet: Set<string>): string | null => {
    let curr: string | undefined = nodeId;
    while (curr) {
      if (levelNodeSet.has(curr)) return curr;
      curr = parentMap.get(curr);
    }
    return null;
  };

  const finalPositions = new Map<string, { x: number; y: number }>();
  const finalLayer = new Map<string, number>();
  const allRemovedEdges: string[] = [];
  let finalMode: LayoutMode = "role-rank";

  // Recursive layout helper
  // Returns:
  // - positions relative to this subtree's top-left (0, 0)
  // - size of this subtree's bounding container
  const layoutSubtreeRecursive = (
    parentId: string | undefined
  ): { relativePositions: Map<string, { x: number; y: number }>; width: number; height: number } => {
    const localNodes = parentId === undefined ? roots : childMap.get(parentId) || [];
    if (localNodes.length === 0) {
      return { relativePositions: new Map(), width: 0, height: 0 };
    }

    // A map to accumulate child positions relative to this container's top-left
    const localSubtreePositions = new Map<string, { x: number; y: number }>();

    // Recursively layout all sub-containers first
    for (const n of localNodes) {
      const hasChildren = childMap.has(n.id) && childMap.get(n.id)!.length > 0;
      if (hasChildren) {
        // Layout the children of n recursively
        const { relativePositions: childrenRelative, width: cW, height: cH } = layoutSubtreeRecursive(n.id);
        
        // Define padding for parent container
        const paddingLeft = 24;
        const paddingTop = 48; // Space for container header text
        const paddingRight = 24;
        const paddingBottom = 24;

        // Size n to perfectly enclose its children
        const dynamicW = Math.max(MIN_NODE_W, cW + paddingLeft + paddingRight);
        const dynamicH = Math.max(MIN_NODE_H, cH + paddingTop + paddingBottom);

        mutableSizes.set(n.id, { w: dynamicW, h: dynamicH });

        // Offset children positions relative to parent top-left
        for (const [cid, pos] of childrenRelative) {
          localSubtreePositions.set(cid, {
            x: paddingLeft + pos.x,
            y: paddingTop + pos.y
          });
        }
      }
    }

    // Lift edges for the local layout level
    const localNodeSet = new Set(localNodes.map((n) => n.id));
    const localEdges: DomainEdge[] = [];
    for (const e of graph.edges) {
      const ancestorSource = findAncestorAtLevel(e.source, localNodeSet);
      const ancestorTarget = findAncestorAtLevel(e.target, localNodeSet);
      if (ancestorSource && ancestorTarget && ancestorSource !== ancestorTarget) {
        localEdges.push({
          id: e.id,
          source: ancestorSource,
          target: ancestorTarget,
          label: e.label,
          data: e.data
        });
      }
    }

    // Intercept: If inside a container (parentId !== undefined) and no local edges exist,
    // arrange the children side-by-side horizontally in a single row.
    if (parentId !== undefined && localEdges.length === 0) {
      let curX = 0;
      const gapX = 48; // Node gap for horizontal layout
      
      const localResultPositions = new Map<string, { x: number; y: number }>();
      for (const n of localNodes) {
        localResultPositions.set(n.id, { x: curX, y: 0 });
        const sz = mutableSizes.get(n.id) || { w: MIN_NODE_W, h: MIN_NODE_H };
        curX += sz.w + gapX;
      }
      
      const boundingW = localNodes.length > 0 ? curX - gapX : 0;
      const boundingH = localNodes.length > 0 ? Math.max(...localNodes.map((n) => (mutableSizes.get(n.id) || { h: MIN_NODE_H }).h)) : 0;

      const relativePos = new Map<string, { x: number; y: number }>();
      for (const n of localNodes) {
        const pos = localResultPositions.get(n.id)!;
        const localRelX = pos.x;
        const localRelY = pos.y;
        relativePos.set(n.id, { x: localRelX, y: localRelY });

        // Offset relative positions of its descendants by n's local relative position
        const children = childMap.get(n.id) || [];
        if (children.length > 0) {
          for (const [descId, dpos] of localSubtreePositions) {
            if (isDescendantOf(descId, n.id, parentMap)) {
              relativePos.set(descId, {
                x: localRelX + dpos.x,
                y: localRelY + dpos.y
              });
            }
          }
        }
        
        // Record layer for final result
        finalLayer.set(n.id, 0);
      }

      return { relativePositions: relativePos, width: boundingW, height: boundingH };
    }

    // Call standard flat layout on this level
    const localResult = computeFlatGraphLayout(localNodes, localEdges, mutableSizes, preferences);
    if (parentId === undefined) {
      finalMode = localResult.mode;
    }
    allRemovedEdges.push(...localResult.layoutEdgesRemoved);

    // Find bounding box of placed local nodes
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (const n of localNodes) {
      const pos = localResult.positions.get(n.id) || { x: 0, y: 0 };
      const sz = mutableSizes.get(n.id) || { w: MIN_NODE_W, h: MIN_NODE_H };
      minX = Math.min(minX, pos.x);
      minY = Math.min(minY, pos.y);
      maxX = Math.max(maxX, pos.x + sz.w);
      maxY = Math.max(maxY, pos.y + sz.h);

      // Record layer for final result
      finalLayer.set(n.id, localResult.layer.get(n.id) ?? 0);
    }

    const boundingW = localNodes.length > 0 ? maxX - minX : 0;
    const boundingH = localNodes.length > 0 ? maxY - minY : 0;

    // Normalize positions relative to (0, 0) of the bounding box
    const relativePos = new Map<string, { x: number; y: number }>();
    for (const n of localNodes) {
      const pos = localResult.positions.get(n.id) || { x: 0, y: 0 };
      const localRelX = pos.x - minX;
      const localRelY = pos.y - minY;
      relativePos.set(n.id, { x: localRelX, y: localRelY });

      // Offset relative positions of its descendants by n's local relative position
      const children = childMap.get(n.id) || [];
      if (children.length > 0) {
        for (const [descId, dpos] of localSubtreePositions) {
          if (isDescendantOf(descId, n.id, parentMap)) {
            relativePos.set(descId, {
              x: localRelX + dpos.x,
              y: localRelY + dpos.y
            });
          }
        }
      }
    }

    return { relativePositions: relativePos, width: boundingW, height: boundingH };
  };

  // Run recursive subtree layout starting from root level
  const { relativePositions: absoluteRelPositions } = layoutSubtreeRecursive(undefined);

  for (const [nid, pos] of absoluteRelPositions) {
    finalPositions.set(nid, {
      x: LAYOUT_ORIGIN_X + pos.x,
      y: LAYOUT_ORIGIN_Y + pos.y
    });
  }

  // Ensure every node in the graph has a position and a layer
  for (const n of graph.nodes) {
    if (!finalPositions.has(n.id)) {
      finalPositions.set(n.id, { x: LAYOUT_ORIGIN_X, y: LAYOUT_ORIGIN_Y });
    }
    if (!finalLayer.has(n.id)) {
      finalLayer.set(n.id, nodeRoleRank(n));
    }
  }

  return {
    positions: finalPositions,
    layer: finalLayer,
    mode: finalMode,
    preferences,
    layoutEdgesRemoved: allRemovedEdges
  };
}

// Helper to check if a node is a descendant of a candidate parent
function isDescendantOf(nodeId: string, parentId: string, parentMap: Map<string, string>): boolean {
  let curr: string | undefined = nodeId;
  while (curr) {
    const p = parentMap.get(curr);
    if (p === parentId) return true;
    curr = p;
  }
  return false;
}
