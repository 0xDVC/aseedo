import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { domainNodeIdFromCustomData } from "../../../shared/glyphs/architecture-glyphs";
import type { DomainGraph } from "../../../shared/domain/domain-graph";
import type { NodeLayoutOverride } from "../../../shared/projection/domain-to-excalidraw";

type AseedoCustom = { readonly aseedo?: { readonly kind?: string } };

export function isAseedoManaged(el: OrderedExcalidrawElement): boolean {
  const k = (el.customData as AseedoCustom | null)?.aseedo?.kind;
  return k === "domain-node" || k === "domain-edge";
}

/** Shapes/edges we author + Excalidraw-bound labels (text without customData) so merges do not pile up ghost text. */
export function collectDomainSceneClusterIds(elements: readonly OrderedExcalidrawElement[]): Set<string> {
  const byId = new Map<string, OrderedExcalidrawElement>();
  for (const el of elements) {
    byId.set(el.id, el);
  }
  const cluster = new Set<string>();
  const addWithBound = (id: string) => {
    if (cluster.has(id)) return;
    const el = byId.get(id);
    if (!el || el.isDeleted) return;
    cluster.add(id);
    const bound = "boundElements" in el && el.boundElements ? el.boundElements : undefined;
    if (bound) {
      for (const b of bound) {
        if (b?.id) addWithBound(b.id);
      }
    }
  };
  for (const el of elements) {
    if (el.isDeleted) continue;
    if (isAseedoManaged(el)) addWithBound(el.id);
  }
  let grew = true;
  while (grew) {
    grew = false;
    for (const el of elements) {
      if (el.isDeleted || cluster.has(el.id)) continue;
      const cid =
        "containerId" in el ? (el as { containerId?: string | null }).containerId : undefined;
      if (cid != null && cid !== "" && cluster.has(cid)) {
        addWithBound(el.id);
        grew = true;
      }
    }
  }
  return cluster;
}

export function isUserOwnedSceneElement(
  el: OrderedExcalidrawElement,
  domainCluster: ReadonlySet<string>
): boolean {
  return !el.isDeleted && !domainCluster.has(el.id);
}

function readBoxOverride(el: OrderedExcalidrawElement): NodeLayoutOverride | null {
  if (el.type === "arrow" || el.type === "text") return null;
  if (!("width" in el) || !("height" in el)) return null;
  const w = Number((el as { width?: number }).width);
  const h = Number((el as { height?: number }).height);
  if (!Number.isFinite(w) || !Number.isFinite(h)) return null;
  return { x: el.x, y: el.y, width: w, height: h };
}

/** Preserve user-dragged domain node boxes across graph:update reprojection. */
export function collectDomainLayoutOverrides(
  elements: readonly OrderedExcalidrawElement[],
  graph: DomainGraph
): Map<string, NodeLayoutOverride> {
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  const overrides = new Map<string, NodeLayoutOverride>();
  const fallback = new Map<string, NodeLayoutOverride>();

  for (const el of elements) {
    if (el.isDeleted) continue;
    const domainId =
      domainNodeIdFromCustomData(el.customData) ??
      ((el.customData as AseedoCustom | null)?.aseedo?.kind === "domain-node" && nodeIds.has(el.id)
        ? el.id
        : null);
    if (domainId == null || !nodeIds.has(domainId)) continue;
    const box = readBoxOverride(el);
    if (box == null) continue;
    if (el.id === domainId) {
      overrides.set(domainId, box);
    } else if (!fallback.has(domainId)) {
      fallback.set(domainId, box);
    }
  }

  for (const [id, box] of fallback) {
    if (!overrides.has(id)) overrides.set(id, box);
  }

  return overrides;
}
