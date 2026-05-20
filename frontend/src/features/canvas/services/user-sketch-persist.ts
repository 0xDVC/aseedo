import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import {
  collectDomainSceneClusterIds,
  isUserOwnedSceneElement
} from "../utils/domain-scene";

const USER_SKETCH_STORAGE_KEY = "aseedo.excalidraw.userElements.v1";
/** Legacy key — domain node positions are no longer persisted (voice updates re-layout). */
const DOMAIN_LAYOUT_STORAGE_KEY = "aseedo.excalidraw.domainLayout.v1";

let userSketchPersistTimer: ReturnType<typeof setTimeout> | undefined;

export function loadUserSketchSeed(): OrderedExcalidrawElement[] | null {
  try {
    const raw = localStorage.getItem(USER_SKETCH_STORAGE_KEY);
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v) || v.length === 0) return null;
    return v as OrderedExcalidrawElement[];
  } catch {
    return null;
  }
}

export function scheduleUserSketchPersist(elements: readonly OrderedExcalidrawElement[]): void {
  const domainCluster = collectDomainSceneClusterIds(elements);
  const userOnly = elements.filter((el) => isUserOwnedSceneElement(el, domainCluster));
  if (userSketchPersistTimer !== undefined) window.clearTimeout(userSketchPersistTimer);
  userSketchPersistTimer = window.setTimeout(() => {
    userSketchPersistTimer = undefined;
    try {
      localStorage.setItem(USER_SKETCH_STORAGE_KEY, JSON.stringify(userOnly));
    } catch (e) {
      console.warn("[aseedo] could not persist sketch annotations", e);
    }
    try {
      localStorage.removeItem(DOMAIN_LAYOUT_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }, 500);
}
