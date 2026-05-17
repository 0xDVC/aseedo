import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import {
  glyphFootprint,
  glyphSkeletonsForNode,
  isGlyphCatalogLoaded,
  resolveGlyph
} from "./architecture-glyphs";

export interface DomainGraph {
  readonly nodes: readonly DomainNode[];
  readonly edges: readonly DomainEdge[];
}

export interface DomainNodeData {
  readonly label: string | undefined;
  readonly nodeType: string | undefined;
}

export interface DomainNode {
  readonly id: string;
  readonly type: string | undefined;
  readonly position: { readonly x: number; readonly y: number };
  readonly parentId: string | undefined;
  readonly data: DomainNodeData;
}

export interface DomainEdgeData {
  readonly edgeType: string | undefined;
}

export interface DomainEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly label: string | undefined;
  readonly data: DomainEdgeData | undefined;
}

const MIN_NODE_W = 200;
const MIN_NODE_H = 88;
const GAP_Y = 20;
const CHILD_INDENT = 28;
const ROOT_GAP_X = 80;
/** Rough px per character for embedded label (~fontSize 13). */
const CHAR_PX = 7.8;
const LINE_H = 19;
const MAX_NODE_W = 420;
/** Vertical gap between ranked layers (edge-aware layout). */
const LAYER_V_GAP = 72;
/** Horizontal gap between nodes in the same layer. */
const H_GAP_LAYER = 56;
const LAYOUT_LEFT = 48;
const LAYOUT_TOP = 48;

interface NodeVisualStyle {
  readonly stroke: string;
  readonly background: string;
  readonly shape: "rectangle" | "ellipse";
}

const NODE_STYLES: Record<string, NodeVisualStyle> = {
  database: { stroke: "#2f6b58", background: "#e8f7f0", shape: "rectangle" },
  external: { stroke: "#946c08", background: "#fff4d6", shape: "ellipse" },
  system: { stroke: "#3d5a99", background: "#edf2ff", shape: "rectangle" },
  service: { stroke: "#496684", background: "#ffffff", shape: "rectangle" },
  component: { stroke: "#5c6570", background: "#f7f9fb", shape: "rectangle" },
  client: { stroke: "#4a6fa5", background: "#eef4fc", shape: "rectangle" },
  queue: { stroke: "#7c3aed", background: "#f5f3ff", shape: "rectangle" },
  cache: { stroke: "#dc2626", background: "#fef2f2", shape: "rectangle" },
  load_balancer: { stroke: "#0d9488", background: "#f0fdfa", shape: "ellipse" },
  gateway: { stroke: "#b45309", background: "#fffbeb", shape: "rectangle" },
  storage: { stroke: "#4338ca", background: "#eef2ff", shape: "rectangle" },
  worker: { stroke: "#15803d", background: "#f0fdf4", shape: "rectangle" }
};

const DEFAULT_NODE_STYLE: NodeVisualStyle = {
  stroke: "#5c6570",
  background: "#ffffff",
  shape: "rectangle"
};

function styleFor(nodeType: string): NodeVisualStyle {
  const fromMap = NODE_STYLES[nodeType];
  return fromMap ?? DEFAULT_NODE_STYLE;
}

function sizeForNode(n: DomainNode): { w: number; h: number } {
  const label = n.data.label ?? n.id;
  const nodeType = n.data.nodeType ?? "service";
  if (isGlyphCatalogLoaded()) {
    const glyphId = resolveGlyph(nodeType, label);
    const { w, h } = glyphFootprint(glyphId);
    return { w, h };
  }
  const maxLen = Math.max(1, label.length);
  let w = Math.max(MIN_NODE_W, Math.ceil(maxLen * CHAR_PX + 48));
  w = Math.min(MAX_NODE_W, w);
  let h = Math.max(MIN_NODE_H, LINE_H + 40);
  const { shape } = styleFor(nodeType);
  if (shape === "ellipse") {
    w = Math.ceil(w * 1.08);
    h = Math.ceil(h * 1.1);
  }
  return { w, h };
}

function nodeSizes(nodes: readonly DomainNode[]): Map<string, { w: number; h: number }> {
  const m = new Map<string, { w: number; h: number }>();
  for (const n of nodes) {
    m.set(n.id, sizeForNode(n));
  }
  return m;
}

function childrenByParent(nodes: readonly DomainNode[]): Map<string, DomainNode[]> {
  const m = new Map<string, DomainNode[]>();
  for (const n of nodes) {
    const p = n.parentId ?? "";
    if (!m.has(p)) m.set(p, []);
    if (n.parentId) {
      const list = m.get(p);
      if (list) list.push(n);
    }
  }
  for (const [, arr] of m) {
    arr.sort((a, b) => a.id.localeCompare(b.id));
  }
  return m;
}

function layoutSubtree(
  id: string,
  x: number,
  y: number,
  childMap: ReadonlyMap<string, DomainNode[]>,
  sizes: ReadonlyMap<string, { w: number; h: number }>,
  positions: Map<string, { x: number; y: number }>
): { w: number; h: number } {
  positions.set(id, { x, y });
  const box = sizes.get(id);
  const nw = box?.w ?? MIN_NODE_W;
  const nh = box?.h ?? MIN_NODE_H;
  const kids = childMap.get(id) ?? [];
  if (kids.length === 0) {
    return { w: nw, h: nh };
  }
  let cy = y + nh + GAP_Y;
  let maxRight = x + nw;
  for (const child of kids) {
    const sub = layoutSubtree(child.id, x + CHILD_INDENT, cy, childMap, sizes, positions);
    maxRight = Math.max(maxRight, x + CHILD_INDENT + sub.w);
    cy += sub.h + GAP_Y;
  }
  const totalH = cy - GAP_Y - y;
  const w = Math.max(nw, maxRight - x) + 24;
  const h = totalH + 24;
  return { w, h };
}

/** Positions from parentId tree only (no edge signal); flat roots form a horizontal row. */
function computePositionsTree(nodes: readonly DomainNode[]): Map<string, { x: number; y: number }> {
  const sizes = nodeSizes(nodes);
  const childMap = childrenByParent(nodes);
  const roots = nodes.filter((n) => !n.parentId).sort((a, b) => a.id.localeCompare(b.id));
  const positions = new Map<string, { x: number; y: number }>();
  let cursorX = 40;
  const topY = 40;
  for (const root of roots) {
    const { w } = layoutSubtree(root.id, cursorX, topY, childMap, sizes, positions);
    cursorX += w + ROOT_GAP_X;
  }
  return positions;
}

function validEdgesForLayout(graph: DomainGraph): DomainEdge[] {
  const idSet = new Set(graph.nodes.map((n) => n.id));
  return graph.edges.filter((e) => idSet.has(e.source) && idSet.has(e.target) && e.source !== e.target);
}

/** Kahn topological order; null if cycle. */
function topologicalOrderIds(nodes: readonly DomainNode[], edges: readonly DomainEdge[]): string[] | null {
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

/** Longest-path rank from sources (DAG). */
function assignLayers(nodes: readonly DomainNode[], edges: readonly DomainEdge[]): Map<string, number> {
  const preds = new Map<string, string[]>();
  for (const n of nodes) preds.set(n.id, []);
  for (const e of edges) preds.get(e.target)!.push(e.source);
  const topo = topologicalOrderIds(nodes, edges);
  if (!topo) return new Map(nodes.map((n) => [n.id, 0]));
  const layer = new Map<string, number>();
  for (const id of topo) {
    let L = 0;
    for (const p of preds.get(id) ?? []) L = Math.max(L, (layer.get(p) ?? 0) + 1);
    layer.set(id, L);
  }
  return layer;
}

/**
 * Sugiyama-style vertical layers: primary flow top → bottom, nodes in one rank on a horizontal row.
 * Rows are centered so single-node chains read as a column, not a horizontal gutter.
 */
function layoutLayeredDAG(
  nodes: readonly DomainNode[],
  layer: ReadonlyMap<string, number>,
  sizes: ReadonlyMap<string, { w: number; h: number }>
): Map<string, { x: number; y: number }> {
  const maxL = Math.max(0, ...nodes.map((n) => layer.get(n.id) ?? 0));
  const byLayer = new Map<number, DomainNode[]>();
  for (const n of nodes) {
    const L = layer.get(n.id) ?? 0;
    if (!byLayer.has(L)) byLayer.set(L, []);
    byLayer.get(L)!.push(n);
  }
  for (let L = 0; L <= maxL; L++) {
    byLayer.get(L)?.sort((a, b) => a.id.localeCompare(b.id));
  }

  interface RowMetric {
    readonly totalW: number;
    readonly maxH: number;
    readonly row: DomainNode[];
  }
  const rowMetrics: RowMetric[] = [];
  for (let L = 0; L <= maxL; L++) {
    const row = byLayer.get(L) ?? [];
    if (row.length === 0) continue;
    const totalW =
      row.reduce((sum, n) => sum + (sizes.get(n.id)?.w ?? MIN_NODE_W), 0) + (row.length - 1) * H_GAP_LAYER;
    const maxH = Math.max(...row.map((n) => sizes.get(n.id)?.h ?? MIN_NODE_H));
    rowMetrics.push({ totalW, maxH, row });
  }

  const maxRowWidth = Math.max(1, ...rowMetrics.map((m) => m.totalW));
  const positions = new Map<string, { x: number; y: number }>();
  let y = LAYOUT_TOP;
  for (const { totalW, maxH, row } of rowMetrics) {
    let x = LAYOUT_LEFT + (maxRowWidth - totalW) / 2;
    for (const n of row) {
      const { w, h } = sizes.get(n.id) ?? { w: MIN_NODE_W, h: MIN_NODE_H };
      positions.set(n.id, { x, y });
      x += w + H_GAP_LAYER;
    }
    y += maxH + LAYER_V_GAP;
  }
  return positions;
}

function computeLayout(
  graph: DomainGraph,
  sizes: ReadonlyMap<string, { w: number; h: number }>
): { positions: Map<string, { x: number; y: number }>; layer: Map<string, number> } {
  const edges = validEdgesForLayout(graph);
  if (edges.length === 0) {
    return {
      positions: computePositionsTree(graph.nodes),
      layer: new Map(graph.nodes.map((n) => [n.id, 0]))
    };
  }
  if (!topologicalOrderIds(graph.nodes, edges)) {
    return {
      positions: computePositionsTree(graph.nodes),
      layer: new Map(graph.nodes.map((n) => [n.id, 0]))
    };
  }
  const layer = assignLayers(graph.nodes, edges);
  const positions = layoutLayeredDAG(graph.nodes, layer, sizes);
  return { positions, layer };
}

function arrowSpec(
  sourceId: string,
  targetId: string,
  positions: ReadonlyMap<string, { x: number; y: number }>,
  sizes: ReadonlyMap<string, { w: number; h: number }>,
  layer: ReadonlyMap<string, number>
): { ax: number; ay: number; points: [number, number][]; width: number; height: number } {
  const p1 = positions.get(sourceId)!;
  const p2 = positions.get(targetId)!;
  const s1 = sizes.get(sourceId)!;
  const s2 = sizes.get(targetId)!;
  const l1 = layer.get(sourceId) ?? 0;
  const l2 = layer.get(targetId) ?? 0;

  const cx1 = p1.x + s1.w / 2;
  const cy1 = p1.y + s1.h / 2;
  const cx2 = p2.x + s2.w / 2;
  const cy2 = p2.y + s2.h / 2;

  let sx: number;
  let sy: number;
  let tx: number;
  let ty: number;

  if (l2 > l1) {
    sx = cx1;
    sy = p1.y + s1.h;
    tx = cx2;
    ty = p2.y;
  } else if (l2 < l1) {
    sx = cx1;
    sy = p1.y;
    tx = cx2;
    ty = p2.y + s2.h;
  } else {
    if (p2.x + s2.w / 2 >= p1.x + s1.w / 2) {
      sx = p1.x + s1.w;
      sy = cy1;
      tx = p2.x;
      ty = cy2;
    } else {
      sx = p1.x;
      sy = cy1;
      tx = p2.x + s2.w;
      ty = cy2;
    }
  }

  const dx = tx - sx;
  const dy = ty - sy;
  const points: [number, number][] = [
    [0, 0],
    [dx, dy]
  ];
  const width = Math.abs(dx);
  const height = Math.abs(dy);
  return { ax: sx, ay: sy, points, width, height };
}

/** Client-supplied positions (e.g. after user drag) applied after auto-layout; arrows follow these boxes. */
export interface NodeLayoutOverride {
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
}

function skeletonForGraph(
  graph: DomainGraph,
  layoutOverrides?: ReadonlyMap<string, NodeLayoutOverride>
): ExcalidrawElementSkeleton[] {
  const sizes = new Map(nodeSizes(graph.nodes));
  const { positions: pos0, layer } = computeLayout(graph, sizes);
  const positions = new Map(pos0);
  if (layoutOverrides) {
    for (const [id, o] of layoutOverrides) {
      if (!positions.has(id)) continue;
      positions.set(id, { x: o.x, y: o.y });
      const sz = sizes.get(id);
      if (sz != null && (o.width != null || o.height != null)) {
        sizes.set(id, { w: o.width ?? sz.w, h: o.height ?? sz.h });
      }
    }
  }
  const skeleton: ExcalidrawElementSkeleton[] = [];

  const legacyManagedNodeMeta = { aseedo: { kind: "domain-node" as const } };
  const domainLocked = { locked: true as const };

  for (const n of graph.nodes) {
    const pos = positions.get(n.id);
    if (!pos) continue;
    const label = n.data.label ?? n.id;
    const nodeType = n.data.nodeType ?? "service";
    const title = nodeType.toUpperCase();

    if (isGlyphCatalogLoaded()) {
      const glyphId = resolveGlyph(nodeType, label);
      skeleton.push(...glyphSkeletonsForNode(n.id, glyphId, pos.x, pos.y, title, label));
      continue;
    }

    const { w, h } = sizes.get(n.id) ?? { w: MIN_NODE_W, h: MIN_NODE_H };
    const { stroke, background, shape } = styleFor(nodeType);
    const base = {
      id: n.id,
      x: pos.x,
      y: pos.y,
      width: w,
      height: h,
      strokeColor: stroke,
      backgroundColor: background,
      customData: legacyManagedNodeMeta,
      label: { text: label, fontSize: 12 }
    };
    if (shape === "ellipse") {
      skeleton.push({ type: "ellipse", ...base, ...domainLocked });
    } else {
      skeleton.push({ type: "rectangle", ...base, ...domainLocked });
    }
  }

  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  for (const e of graph.edges) {
    if (!nodeIds.has(e.source) || !nodeIds.has(e.target)) continue;
    const p1 = positions.get(e.source);
    const p2 = positions.get(e.target);
    const s1 = sizes.get(e.source);
    const s2 = sizes.get(e.target);
    if (!p1 || !p2 || !s1 || !s2) continue;

    const { ax, ay, points, width, height } = arrowSpec(e.source, e.target, positions, sizes, layer);
    skeleton.push({
      type: "arrow",
      id: `edge:${e.id}`,
      x: ax,
      y: ay,
      width,
      height,
      strokeColor: "#64748b",
      strokeWidth: 2,
      locked: true,
      customData: { aseedo: { kind: "domain-edge" as const } },
      points,
      ...(e.label != null
        ? {
            label: {
              text: e.label,
              fontSize: 11
            }
          }
        : {})
    });
  }

  return skeleton;
}

export function domainGraphToExcalidrawElements(
  graph: DomainGraph,
  layoutOverrides?: ReadonlyMap<string, NodeLayoutOverride>
): ReturnType<typeof convertToExcalidrawElements> {
  return convertToExcalidrawElements(skeletonForGraph(graph, layoutOverrides), { regenerateIds: false });
}
