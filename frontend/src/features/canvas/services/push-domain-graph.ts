import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { MutableRefObject } from "react";
import type { DomainGraph } from "../../../shared/domain/domain-graph";
import { graphStructureSignature } from "../../../shared/layout/graph-layout";
import { domainGraphToExcalidrawElements } from "../../../shared/projection/domain-to-excalidraw";
import {
  collectDomainLayoutOverrides,
  collectDomainSceneClusterIds,
  isAseedoManaged,
  isUserOwnedSceneElement
} from "../utils/domain-scene";
import { loadUserSketchSeed } from "./user-sketch-persist";

/** Keep the viewport framed on domain nodes (glyphs + labels + edges). */
function frameDomainGraphOnCanvas(api: ExcalidrawImperativeAPI, animate: boolean): void {
  const targets = api.getSceneElements().filter((el) => !el.isDeleted && isAseedoManaged(el));
  if (targets.length === 0) return;
  api.scrollToContent(targets, { fitToContent: true, animate });
}

export interface PushDomainGraphOpts {
  readonly lastGraphNodeCountRef: MutableRefObject<number>;
  readonly lastGraphSignatureRef: MutableRefObject<string | null>;
  readonly sketchSeedRef: MutableRefObject<OrderedExcalidrawElement[] | null | "init">;
  readonly lastKnownDomainGraphRef: MutableRefObject<DomainGraph | null>;
  readonly pendingLocalAddsRef: MutableRefObject<Set<string>>;
  readonly suppressCanvasSyncRef: MutableRefObject<number>;
}

export function pushDomainGraph(
  api: ExcalidrawImperativeAPI,
  graph: DomainGraph,
  opts: PushDomainGraphOpts
): void {
  opts.suppressCanvasSyncRef.current += 1;
  try {
    const current = api.getSceneElements();
    const domainCluster = collectDomainSceneClusterIds(current);
    let userEls = current.filter((el) => isUserOwnedSceneElement(el, domainCluster));

    if (opts.sketchSeedRef.current === "init") {
      opts.sketchSeedRef.current = loadUserSketchSeed();
    }
    if (
      userEls.length === 0 &&
      opts.sketchSeedRef.current !== null &&
      opts.sketchSeedRef.current.length > 0
    ) {
      userEls = opts.sketchSeedRef.current.filter((e) => !e.isDeleted);
      opts.sketchSeedRef.current = null;
    }

    const signature = graphStructureSignature(graph);
    const restructured = signature !== opts.lastGraphSignatureRef.current;
    opts.lastGraphSignatureRef.current = signature;
    if (restructured) {
      console.info(
        `[aseedo] layout restructure (${graph.nodes.length} nodes, ${graph.edges.length} edges)`
      );
    }

    const layoutOverrides = collectDomainLayoutOverrides(current, graph);
    const fresh = domainGraphToExcalidrawElements(graph, layoutOverrides);
    const merged = [...fresh, ...userEls];
    api.updateScene({
      elements: merged,
      captureUpdate: CaptureUpdateAction.NEVER
    });

    opts.lastKnownDomainGraphRef.current = graph;
    for (const n of graph.nodes) {
      opts.pendingLocalAddsRef.current.delete(n.id);
    }

    opts.lastGraphNodeCountRef.current = graph.nodes.length;

    requestAnimationFrame(() => {
      frameDomainGraphOnCanvas(api, restructured);
    });
  } catch (err) {
    console.error("[aseedo] Excalidraw: failed to apply domain graph:", err);
  } finally {
    requestAnimationFrame(() => {
      opts.suppressCanvasSyncRef.current -= 1;
    });
  }
}
