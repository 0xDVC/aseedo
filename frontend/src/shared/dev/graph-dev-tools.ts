import { diagnoseDomainGraph, type DomainGraph, type DomainGraphDiagnosis } from "../projection/domain-to-excalidraw";
import {
  setSessionLayoutOverride,
  type LayoutPreferenceOverride
} from "../layout/graph-layout-prefs";
import type { LayoutDirection, LayoutStrategy } from "../domain/domain-graph";

export interface AseedoDevTools {
  readonly graph: DomainGraph | null;
  diagnose(graph?: DomainGraph): DomainGraphDiagnosis | null;
  copyGraph(): string | null;
  print(): void;
  /** Override auto layout (stored in localStorage; applies on next graph render). */
  setLayoutPrefs(prefs: LayoutPreferenceOverride): void;
  clearLayoutPrefs(): void;
}

/** Browser console helpers (dev only): inspect server graph vs projection. */
export function installAseedoDevTools(getGraph: () => DomainGraph | null): AseedoDevTools {
  const tools: AseedoDevTools = {
    get graph() {
      return getGraph();
    },
    diagnose(input?: DomainGraph) {
      const g = input ?? getGraph();
      if (!g) {
        console.warn("[aseedo] no graph loaded yet — run a voice session until graph:update");
        return null;
      }
      const d = diagnoseDomainGraph(g);
      console.info(
        `[aseedo] diagnose mode=${d.layoutMode} direction=${d.layoutDirection} strategy=${d.layoutStrategy} reciprocal=${d.reciprocalEdgePairs.join(", ") || "none"} layoutDropped=${d.layoutEdgesRemoved.join(", ") || "none"}`
      );
      console.table(
        d.nodes.map((n) => ({
          id: n.id,
          label: n.label,
          nodeType: n.nodeType,
          glyph: n.glyph.glyphId,
          via: n.glyph.via + (n.glyph.detail ? ` (${n.glyph.detail})` : ""),
          layer: n.layer,
          x: Math.round(n.position.x),
          y: Math.round(n.position.y)
        }))
      );
      console.table(
        d.edges.map((e) => ({
          id: e.id,
          from: e.source,
          to: e.target,
          edgeType: e.edgeType
        }))
      );
      return d;
    },
    copyGraph() {
      const g = getGraph();
      if (!g) {
        console.warn("[aseedo] no graph to copy");
        return null;
      }
      const json = JSON.stringify(g, null, 2);
      void navigator.clipboard?.writeText(json).catch(() => {
        console.info("[aseedo] clipboard unavailable — graph JSON logged below");
        console.log(json);
      });
      console.info("[aseedo] graph JSON on clipboard (paste into a .json file to replay)");
      return json;
    },
    print() {
      tools.diagnose();
    },
    setLayoutPrefs(prefs: LayoutPreferenceOverride) {
      setSessionLayoutOverride(prefs);
      console.info(
        "[aseedo] dev-only layout override — production auto-layout ignores this; trigger graph:update to re-render",
        prefs
      );
    },
    clearLayoutPrefs() {
      setSessionLayoutOverride(null);
      console.info("[aseedo] layout prefs cleared — using auto-detect on next render");
    }
  };

  (globalThis as unknown as { __aseedo: AseedoDevTools }).__aseedo = tools;
  console.info(
    "[aseedo] dev: __aseedo.diagnose() | setLayoutPrefs({ direction: 'LR'|'TB', strategy: 'hierarchical'|'cyclic'|'role-rank' })"
  );
  return tools;
}

export type { LayoutDirection, LayoutStrategy };
