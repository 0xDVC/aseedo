import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import {
  glyphFootprint,
  glyphSkeletonsForNode,
  isGlyphCatalogLoaded,
  resolveGlyph,
  resolveGlyphWithMeta,
  type GlyphResolution
} from "../glyphs/architecture-glyphs";
import {
  computeGraphLayout,
  reciprocalEdgePairs,
  validEdgesForLayout,
  type DomainGraphLayoutMeta,
  type GraphLayoutResult,
  type LayoutDirection,
  type LayoutMode,
  type LayoutPreferences
} from "../layout/graph-layout";
import type { DomainEdge, DomainGraph, DomainNode, DomainNodeData, DomainEdgeData } from "../domain/domain-graph";
import { EXCALIDRAW_HAND_FONT } from "./excalidraw-fonts";

export type {
  DomainEdge,
  DomainEdgeData,
  DomainGraph,
  DomainGraphLayoutMeta,
  DomainNode,
  DomainNodeData,
  LayoutDirection,
  LayoutMode,
  LayoutPreferences
};

const MIN_NODE_W = 200;
const MIN_NODE_H = 88;
const GAP_Y = 20;
const CHILD_INDENT = 28;
const ROOT_GAP_X = 80;
/** Rough px per character for embedded label (~fontSize 13). */
const CHAR_PX = 7.8;
const LINE_H = 19;
const MAX_NODE_W = 420;
interface NodeVisualStyle {
  readonly stroke: string;
  readonly background: string;
  readonly shape: "rectangle" | "ellipse";
}

interface EdgeVisualStyle {
  readonly stroke: string;
  readonly width: number;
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

const EDGE_STYLES: Record<string, EdgeVisualStyle> = {
  calls: { stroke: "#2563eb", width: 2 },
  routes: { stroke: "#2563eb", width: 2 },
  reads: { stroke: "#475569", width: 2 },
  writes: { stroke: "#475569", width: 2 },
  stores: { stroke: "#475569", width: 2 },
  publishes: { stroke: "#ea580c", width: 2 },
  consumes: { stroke: "#ea580c", width: 2 },
  depends_on: { stroke: "#334155", width: 2 },
  protects: { stroke: "#16a34a", width: 2 },
  rejects: { stroke: "#dc2626", width: 2 }
};

const DEFAULT_EDGE_STYLE: EdgeVisualStyle = { stroke: "#64748b", width: 2 };

function styleFor(nodeType: string): NodeVisualStyle {
  const fromMap = NODE_STYLES[nodeType];
  return fromMap ?? DEFAULT_NODE_STYLE;
}

function edgeStyleFor(edgeType: string | undefined): EdgeVisualStyle {
  if (!edgeType) return DEFAULT_EDGE_STYLE;
  return EDGE_STYLES[edgeType] ?? DEFAULT_EDGE_STYLE;
}

function sizeForNode(n: DomainNode): { w: number; h: number } {
  const label = n.data.label ?? n.id;
  const nodeType = n.data.nodeType ?? "service";
  if (isGlyphCatalogLoaded()) {
    const glyphId = resolveGlyph(nodeType, label);
    const { w, h } = glyphFootprint(glyphId, label);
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

export interface DomainGraphNodeDiagnosis {
  readonly id: string;
  readonly label: string;
  readonly nodeType: string;
  readonly parentId: string | undefined;
  readonly glyph: GlyphResolution;
  readonly layer: number;
  readonly position: { readonly x: number; readonly y: number };
}

export interface DomainGraphDiagnosis {
  readonly layoutMode: LayoutMode;
  readonly layoutDirection: LayoutDirection;
  readonly layoutStrategy: LayoutPreferences["strategy"];
  readonly hasCycle: boolean;
  readonly reciprocalEdgePairs: readonly string[];
  readonly layoutEdgesRemoved: readonly string[];
  readonly nodes: readonly DomainGraphNodeDiagnosis[];
  readonly edges: readonly {
    readonly id: string;
    readonly source: string;
    readonly target: string;
    readonly edgeType: string;
    readonly label: string | undefined;
  }[];
}

/** Inspect graph → glyph + layout without mutating the canvas (dev / evaluation). */
export function diagnoseDomainGraph(graph: DomainGraph): DomainGraphDiagnosis {
  const sizes = nodeSizes(graph.nodes);
  const layoutEdges = validEdgesForLayout(graph);
  const hasCycle = reciprocalEdgePairs(layoutEdges).length > 0;
  const { positions, layer, mode, preferences, layoutEdgesRemoved } = computeGraphLayout(graph, sizes);

  const nodes: DomainGraphNodeDiagnosis[] = graph.nodes.map((n) => {
    const label = n.data.label ?? n.id;
    const nodeType = n.data.nodeType ?? "service";
    const pos = positions.get(n.id) ?? { x: 0, y: 0 };
    return {
      id: n.id,
      label,
      nodeType,
      parentId: n.parentId,
      glyph: resolveGlyphWithMeta(nodeType, label),
      layer: layer.get(n.id) ?? 0,
      position: { x: pos.x, y: pos.y }
    };
  });

  const edges = graph.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    edgeType: e.data?.edgeType ?? "",
    label: e.label
  }));

  return {
    layoutMode: mode,
    layoutDirection: preferences.direction,
    layoutStrategy: preferences.strategy,
    hasCycle,
    reciprocalEdgePairs: reciprocalEdgePairs(layoutEdges),
    layoutEdgesRemoved,
    nodes,
    edges
  };
}

function arrowSpec(
  sourceId: string,
  targetId: string,
  positions: ReadonlyMap<string, { x: number; y: number }>,
  sizes: ReadonlyMap<string, { w: number; h: number }>,
  layer: ReadonlyMap<string, number>,
  layout: GraphLayoutResult
): { ax: number; ay: number; points: [number, number][]; width: number; height: number } {
  const p1 = positions.get(sourceId)!;
  const p2 = positions.get(targetId)!;
  const s1 = sizes.get(sourceId)!;
  const s2 = sizes.get(targetId)!;

  const cx1 = p1.x + s1.w / 2;
  const cy1 = p1.y + s1.h / 2;
  const cx2 = p2.x + s2.w / 2;
  const cy2 = p2.y + s2.h / 2;

  if (layout.mode === "cyclic-ring") {
    const dx = cx2 - cx1;
    const dy = cy2 - cy1;
    return {
      ax: cx1,
      ay: cy1,
      points: [
        [0, 0],
        [dx, dy]
      ],
      width: Math.abs(dx),
      height: Math.abs(dy)
    };
  }

  const l1 = layer.get(sourceId) ?? 0;
  const l2 = layer.get(targetId) ?? 0;
  const dir = layout.preferences.direction;

  let sx: number;
  let sy: number;
  let tx: number;
  let ty: number;

  if (dir === "LR") {
    if (l2 > l1) {
      sx = p1.x + s1.w;
      sy = cy1;
      tx = p2.x;
      ty = cy2;
    } else if (l2 < l1) {
      sx = p1.x;
      sy = cy1;
      tx = p2.x + s2.w;
      ty = cy2;
    } else if (cy2 >= cy1) {
      sx = cx1;
      sy = p1.y + s1.h;
      tx = cx2;
      ty = p2.y;
    } else {
      sx = cx1;
      sy = p1.y;
      tx = cx2;
      ty = p2.y + s2.h;
    }
  } else if (l2 > l1) {
    sx = cx1;
    sy = p1.y + s1.h;
    tx = cx2;
    ty = p2.y;
  } else if (l2 < l1) {
    sx = cx1;
    sy = p1.y;
    tx = cx2;
    ty = p2.y + s2.h;
  } else if (cx2 >= cx1) {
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

  const dx = tx - sx;
  const dy = ty - sy;
  return {
    ax: sx,
    ay: sy,
    points: [
      [0, 0],
      [dx, dy]
    ],
    width: Math.abs(dx),
    height: Math.abs(dy)
  };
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
  const layoutResult = computeGraphLayout(graph, sizes);
  const { positions: pos0, layer } = layoutResult;
  const positions = new Map(pos0);
  const childMap = childrenByParent(graph.nodes);

  if (layoutOverrides) {
    for (const [id, o] of layoutOverrides) {
      if (!positions.has(id)) continue;
      positions.set(id, { x: o.x, y: o.y });
      
      const hasKids = (childMap.get(id)?.length ?? 0) > 0;
      if (!hasKids) {
        const sz = sizes.get(id);
        if (sz != null && (o.width != null || o.height != null)) {
          sizes.set(id, { w: o.width ?? sz.w, h: o.height ?? sz.h });
        }
      }
    }
  }
  const skeleton: ExcalidrawElementSkeleton[] = [];

  const legacyManagedNodeMeta = { aseedo: { kind: "domain-node" as const } };

  for (const n of graph.nodes) {
    const pos = positions.get(n.id);
    if (!pos) continue;
    const label = n.data.label ?? n.id;
    const nodeType = n.data.nodeType ?? "service";
    const title = nodeType.toUpperCase();

    const hasChildren = (childMap.get(n.id)?.length ?? 0) > 0;
    if (hasChildren) {
      const { w, h } = sizes.get(n.id) ?? { w: MIN_NODE_W, h: MIN_NODE_H };
      const { stroke, background } = styleFor(nodeType);
      const groupId = `${n.id}__group`;
      const containerCustomData = {
        aseedo: {
          kind: "domain-node" as const,
          domainId: n.id,
          glyphId: "container"
        }
      };
      
      // Draw as a premium container box with roughness and dashed borders
      skeleton.push({
        type: "rectangle",
        id: n.id,
        x: pos.x,
        y: pos.y,
        width: w,
        height: h,
        strokeColor: stroke,
        backgroundColor: background,
        fillStyle: "hachure",
        strokeStyle: "dashed",
        strokeWidth: 2,
        roughness: 1,
        customData: containerCustomData,
        groupIds: [groupId],
        locked: false
      });

      // Draw container header text label at the top (without bracketed type prefix)
      skeleton.push({
        type: "text",
        id: `${n.id}__header`,
        x: pos.x + 16,
        y: pos.y + 12,
        width: w - 32,
        height: 20,
        text: label,
        fontSize: 13,
        fontFamily: EXCALIDRAW_HAND_FONT,
        strokeColor: stroke,
        customData: containerCustomData,
        groupIds: [groupId],
        locked: false
      });
      continue;
    }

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
      customData: {
        aseedo: {
          kind: "domain-node" as const,
          domainId: n.id,
          glyphId: "fallback"
        }
      },
      groupIds: [`${n.id}__group`],
      label: { text: label, fontSize: 12, fontFamily: EXCALIDRAW_HAND_FONT }
    };
    if (shape === "ellipse") {
      skeleton.push({ type: "ellipse", ...base });
    } else {
      skeleton.push({ type: "rectangle", ...base });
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

    const { ax, ay, width, height } = arrowSpec(
      e.source,
      e.target,
      positions,
      sizes,
      layer,
      layoutResult
    );
    const edgeStyle = edgeStyleFor(e.data?.edgeType);
    skeleton.push({
      type: "arrow",
      id: `edge:${e.id}`,
      x: ax,
      y: ay,
      width,
      height,
      start: { id: e.source },
      end: { id: e.target },
      strokeColor: edgeStyle.stroke,
      strokeWidth: edgeStyle.width,
      locked: false,
      customData: { aseedo: { kind: "domain-edge" as const } },
      ...(e.label != null
        ? {
            label: {
              text: e.label,
              fontSize: 11,
              fontFamily: EXCALIDRAW_HAND_FONT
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
