import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { domainNodeIdFromCustomData } from "../glyphs/architecture-glyphs";
import type { DomainGraph } from "../domain/domain-graph";

/** Mirrors `internal/graph.Command` JSON for `graph:patch`. */
export type GraphPatchCommand =
  | { type: "add_node"; nodeId: string; name: string; nodeType: string; parent?: string }
  | { type: "delete_node"; nodeId: string }
  | { type: "delete_edge"; edgeId: string }
  | { type: "rename_node"; nodeId: string; newName: string };

type AseedoCustom = { readonly aseedo?: { readonly kind?: string; readonly domainId?: string } };

const DEFAULT_MANUAL_NODE_TYPE = "component";
function normLabel(s: string): string {
  return s.trim().replace(/\s+/g, " ");
}

function isDomainManaged(el: OrderedExcalidrawElement): boolean {
  const k = (el.customData as AseedoCustom | null)?.aseedo?.kind;
  return k === "domain-node" || k === "domain-edge";
}

function isArchitecturalShape(el: OrderedExcalidrawElement): boolean {
  return el.type === "rectangle" || el.type === "ellipse" || el.type === "diamond";
}

function parseEdgeDomainId(elementId: string): string | null {
  if (!elementId.startsWith("edge:")) return null;
  return elementId.slice("edge:".length);
}

function inferShapeLabel(el: OrderedExcalidrawElement, byId: ReadonlyMap<string, OrderedExcalidrawElement>): string {
  const bound = "boundElements" in el && el.boundElements ? el.boundElements : null;
  if (bound) {
    for (const b of bound) {
      if (b.type !== "text") continue;
      const t = byId.get(b.id);
      if (t && t.type === "text" && "text" in t) {
        const raw = String((t as { text?: string }).text ?? "");
        const line = labelLineFromNodeText(raw);
        if (line.length > 0) return line;
      }
    }
  }
  if (el.type === "text" && "text" in el) {
    const raw = String((el as { text?: string }).text ?? "");
    const line = labelLineFromNodeText(raw);
    if (line.length > 0) return line;
  }
  return "Untitled";
}

/** Second line of "TYPE\\nlabel" titles; first line if single line. */
function labelLineFromNodeText(raw: string): string {
  const lines = raw.split("\n").map((l) => l.trim());
  if (lines.length >= 2 && lines[1]!.length > 0) return lines[1]!;
  return lines[0] ?? "";
}

function labelFromHeader(raw: string): string {
  const match = raw.match(/^\[[^\]]+\]\s*(.*)$/i);
  if (match) {
    return match[1]!.trim();
  }
  return raw.trim();
}

function isManagedDomainNode(el: OrderedExcalidrawElement): boolean {
  return domainNodeIdFromCustomData(el.customData) != null;
}

/**
 * Builds graph commands from the current Excalidraw scene vs the last server graph.
 * Skips `add_node` for ids in `pendingLocalAdds` (awaiting graph:update).
 */
export function diffCanvasToPatchCommands(
  last: DomainGraph,
  elements: readonly OrderedExcalidrawElement[],
  pendingLocalAdds: ReadonlySet<string>
): GraphPatchCommand[] {
  const byId = new Map<string, OrderedExcalidrawElement>();
  for (const el of elements) {
    byId.set(el.id, el);
  }

  const lastNodeById = new Map(last.nodes.map((n) => [n.id, n]));
  const lastNodeIds = new Set(lastNodeById.keys());
  const lastEdgeIds = new Set(last.edges.map((e) => e.id));

  const managedNodeIds = new Set<string>();
  const managedNodeLabels = new Map<string, string>();
  const managedEdgeIds = new Set<string>();

  for (const el of elements) {
    if (el.isDeleted) continue;
    const kind = (el.customData as AseedoCustom | null)?.aseedo?.kind;
    const domainId = domainNodeIdFromCustomData(el.customData);
    if (domainId != null) {
      managedNodeIds.add(domainId);
      if (el.id.endsWith("__label") && el.type === "text" && "text" in el) {
        const line = labelLineFromNodeText(String((el as { text?: string }).text ?? ""));
        if (line.length > 0) managedNodeLabels.set(domainId, line);
      } else if (el.id.endsWith("__header") && el.type === "text" && "text" in el) {
        const raw = String((el as { text?: string }).text ?? "");
        const line = labelFromHeader(raw);
        if (line.length > 0) managedNodeLabels.set(domainId, line);
      } else if (!managedNodeLabels.has(domainId) || el.id === domainId) {
        const inferred = inferShapeLabel(el, byId);
        if (inferred !== "Untitled" || !managedNodeLabels.has(domainId)) {
          managedNodeLabels.set(domainId, inferred);
        }
      }
    } else if (kind === "domain-node" && isArchitecturalShape(el)) {
      managedNodeIds.add(el.id);
      managedNodeLabels.set(el.id, inferShapeLabel(el, byId));
    } else if (kind === "domain-edge" && el.type === "arrow") {
      const eid = parseEdgeDomainId(el.id);
      if (eid) managedEdgeIds.add(eid);
    }
  }

  const cmds: GraphPatchCommand[] = [];

  for (const eid of lastEdgeIds) {
    if (!managedEdgeIds.has(eid)) {
      cmds.push({ type: "delete_edge", edgeId: eid });
    }
  }

  for (const nid of lastNodeIds) {
    if (!managedNodeIds.has(nid)) {
      cmds.push({ type: "delete_node", nodeId: nid });
    }
  }

  for (const el of elements) {
    if (el.isDeleted || !isArchitecturalShape(el)) continue;
    if (isDomainManaged(el) || isManagedDomainNode(el)) continue;
    if (lastNodeById.has(el.id)) continue;
    if (pendingLocalAdds.has(el.id)) continue;
    const name = inferShapeLabel(el, byId);
    cmds.push({
      type: "add_node",
      nodeId: el.id,
      name: name.length > 0 ? name : "Untitled",
      nodeType: DEFAULT_MANUAL_NODE_TYPE
    });
  }

  for (const id of managedNodeIds) {
    const prev = lastNodeById.get(id);
    if (!prev) continue;
    const prevName = normLabel(prev.data.label ?? prev.id);
    const nextName = normLabel(managedNodeLabels.get(id) ?? "");
    if (nextName.length > 0 && prevName.toLowerCase() !== nextName.toLowerCase()) {
      cmds.push({ type: "rename_node", nodeId: id, newName: nextName });
    }
  }

  return cmds;
}
