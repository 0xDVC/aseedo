import { useCallback, useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import { createRoot } from "react-dom/client";
import "@excalidraw/excalidraw/index.css";
import "./styles.css";
import { CaptureUpdateAction, Excalidraw } from "@excalidraw/excalidraw";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { domainNodeIdFromCustomData } from "./architecture-glyphs";
import { domainGraphToExcalidrawElements } from "./domain-to-excalidraw";
import type { DomainGraph, NodeLayoutOverride } from "./domain-to-excalidraw";
import { diffCanvasToPatchCommands } from "./canvas-graph-sync";
import { createAudioStreamer } from "./audio-stream";
import {
  ClarificationModal,
  type ClarificationCandidate,
  type ClarificationPrompt
} from "./ClarificationModal";

interface ParseOk<TValue> {
  readonly ok: true;
  readonly value: TValue;
}

interface ParseErr {
  readonly ok: false;
}

type ParseResult<TValue> = ParseOk<TValue> | ParseErr;

type Message =
  | { readonly type: "graph:update"; readonly graph?: DomainGraph }
  | { readonly type: "mode"; readonly mode: string }
  | { readonly type: "agent:status"; readonly status: string }
  | { readonly type: "settings"; readonly settings: unknown }
  | { readonly type: "cost"; readonly cost: unknown }
  | {
      readonly type: "config";
      readonly wsPath: string | undefined;
      readonly sessionId?: number;
      readonly transcriptionEngine?: string;
    }
  | { readonly type: "error"; readonly message: string }
  | { readonly type: "transcript:partial"; readonly text?: string }
  | { readonly type: "transcript:committed"; readonly text?: string }
  | {
      readonly type: "graph:ambiguous";
      readonly ref: string;
      readonly correlationId: string;
      readonly candidates: readonly ClarificationCandidate[];
    };

const USER_SKETCH_STORAGE_KEY = "aseedo.excalidraw.userElements.v1";
const DOMAIN_LAYOUT_STORAGE_KEY = "aseedo.excalidraw.domainLayout.v1";

type AseedoCustom = { readonly aseedo?: { readonly kind?: string } };

function isAseedoManaged(el: OrderedExcalidrawElement): boolean {
  const k = (el.customData as AseedoCustom | null)?.aseedo?.kind;
  return k === "domain-node" || k === "domain-edge";
}

/** Shapes/edges we author + Excalidraw-bound labels (text without customData) so merges do not pile up ghost text. */
function collectDomainSceneClusterIds(elements: readonly OrderedExcalidrawElement[]): Set<string> {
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

function isUserOwnedSceneElement(el: OrderedExcalidrawElement, domainCluster: ReadonlySet<string>): boolean {
  return !el.isDeleted && !domainCluster.has(el.id);
}

function collectNodeLayoutOverrides(elements: readonly OrderedExcalidrawElement[]): Map<string, NodeLayoutOverride> {
  const m = new Map<string, NodeLayoutOverride>();
  for (const el of elements) {
    if (el.isDeleted) continue;
    const domainId = domainNodeIdFromCustomData(el.customData);
    if (domainId != null && el.id === domainId) {
      m.set(domainId, { x: el.x, y: el.y, width: el.width, height: el.height });
      continue;
    }
    const k = (el.customData as AseedoCustom | null)?.aseedo?.kind;
    if (k !== "domain-node") continue;
    if (el.type !== "rectangle" && el.type !== "ellipse" && el.type !== "diamond") continue;
    m.set(el.id, { x: el.x, y: el.y, width: el.width, height: el.height });
  }
  return m;
}

function loadDomainLayoutCache(): Map<string, NodeLayoutOverride> | null {
  try {
    const raw = localStorage.getItem(DOMAIN_LAYOUT_STORAGE_KEY);
    if (!raw) return null;
    const o: unknown = JSON.parse(raw);
    if (typeof o !== "object" || o === null) return null;
    const rec = o as Record<string, unknown>;
    const m = new Map<string, NodeLayoutOverride>();
    for (const [id, v] of Object.entries(rec)) {
      if (typeof v !== "object" || v === null) continue;
      const p = v as Record<string, unknown>;
      if (typeof p.x !== "number" || typeof p.y !== "number") continue;
      m.set(id, {
        x: p.x,
        y: p.y,
        ...(typeof p.width === "number" ? { width: p.width } : {}),
        ...(typeof p.height === "number" ? { height: p.height } : {})
      });
    }
    return m.size > 0 ? m : null;
  } catch {
    return null;
  }
}

function loadUserSketchSeed(): OrderedExcalidrawElement[] | null {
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

let userSketchPersistTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleUserSketchPersist(elements: readonly OrderedExcalidrawElement[]): void {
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
      const layout = collectNodeLayoutOverrides(elements);
      if (layout.size > 0) {
        localStorage.setItem(
          DOMAIN_LAYOUT_STORAGE_KEY,
          JSON.stringify(Object.fromEntries(layout))
        );
      } else {
        localStorage.removeItem(DOMAIN_LAYOUT_STORAGE_KEY);
      }
    } catch (e) {
      console.warn("[aseedo] could not persist domain layout", e);
    }
  }, 500);
}

interface PushDomainGraphOpts {
  readonly lastGraphNodeCountRef: MutableRefObject<number>;
  readonly sketchSeedRef: MutableRefObject<OrderedExcalidrawElement[] | null | "init">;
  readonly domainLayoutCacheRef: MutableRefObject<Map<string, NodeLayoutOverride> | null | "init">;
  readonly lastKnownDomainGraphRef: MutableRefObject<DomainGraph | null>;
  readonly pendingLocalAddsRef: MutableRefObject<Set<string>>;
  readonly suppressCanvasSyncRef: MutableRefObject<number>;
}

function pushDomainGraph(api: ExcalidrawImperativeAPI, graph: DomainGraph, opts: PushDomainGraphOpts): void {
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

    if (opts.domainLayoutCacheRef.current === "init") {
      opts.domainLayoutCacheRef.current = loadDomainLayoutCache();
    }
    const cachedDomainLayout = opts.domainLayoutCacheRef.current;
    const fromScene = collectNodeLayoutOverrides(current);
    const overrides = new Map<string, NodeLayoutOverride>();
    if (cachedDomainLayout) {
      for (const [id, o] of cachedDomainLayout) overrides.set(id, o);
    }
    for (const [id, o] of fromScene) overrides.set(id, o);

    const fresh = domainGraphToExcalidrawElements(graph, overrides);
    const merged = [...fresh, ...userEls];
    api.updateScene({
      elements: merged,
      captureUpdate: CaptureUpdateAction.NEVER
    });

    opts.lastKnownDomainGraphRef.current = graph;
    for (const n of graph.nodes) {
      opts.pendingLocalAddsRef.current.delete(n.id);
    }

    const wasEmpty = opts.lastGraphNodeCountRef.current === 0;
    const nowNonEmpty = graph.nodes.length > 0;
    opts.lastGraphNodeCountRef.current = graph.nodes.length;
    if (wasEmpty && nowNonEmpty) {
      requestAnimationFrame(() => {
        api.scrollToContent(undefined, {
          fitToViewport: true,
          viewportZoomFactor: 0.9,
          animate: false
        });
      });
    }
  } catch (err) {
    console.error("[aseedo] Excalidraw: failed to apply domain graph:", err);
  } finally {
    requestAnimationFrame(() => {
      opts.suppressCanvasSyncRef.current -= 1;
    });
  }
}

function App() {
  useEffect(() => {
    console.info("[aseedo] status, transcript, and graph events log here (prefix [aseedo])");
  }, []);

  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const pendingGraphRef = useRef<DomainGraph | null>(null);
  const sessionIdRef = useRef(1);
  const wsRef = useRef<WebSocket | null>(null);
  const micSessionRef = useRef<{
    media: MediaStream;
    streamer: { close: () => Promise<void> };
    id: string;
  } | null>(null);
  const [connection, setConnection] = useState<"connecting" | "connected" | "reconnecting">("connecting");
  const [micOn, setMicOn] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [clarification, setClarification] = useState<ClarificationPrompt | null>(null);

  const lastGraphNodeCountRef = useRef(0);
  const sketchSeedRef = useRef<OrderedExcalidrawElement[] | null | "init">("init");
  const domainLayoutCacheRef = useRef<Map<string, NodeLayoutOverride> | null | "init">("init");
  const lastKnownDomainGraphRef = useRef<DomainGraph | null>(null);
  const pendingLocalAddsRef = useRef<Set<string>>(new Set());
  const suppressCanvasSyncRef = useRef(0);
  const canvasSyncTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const resolveClarification = useCallback((chosenNodeId: string) => {
    if (!clarification) return;
    const ws = wsRef.current;
    if (ws?.readyState !== WebSocket.OPEN) {
      console.warn("[aseedo] cannot resolve: WebSocket not open");
      return;
    }
    ws.send(
      JSON.stringify({
        type: "graph:resolve",
        correlationId: clarification.correlationId,
        chosenNodeId
      })
    );
    setClarification(null);
  }, [clarification]);

  const sendGraphHistory = useCallback((type: "graph:undo" | "graph:redo") => {
    const ws = wsRef.current;
    if (ws?.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type }));
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.altKey) return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA")
      ) {
        return;
      }
      if (e.key === "z" && !e.shiftKey) {
        e.preventDefault();
        sendGraphHistory("graph:undo");
      } else if ((e.key === "z" && e.shiftKey) || e.key === "y") {
        e.preventDefault();
        sendGraphHistory("graph:redo");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sendGraphHistory]);

  const queueCanvasSyncToServer = useCallback(() => {
    if (canvasSyncTimerRef.current !== undefined) {
      window.clearTimeout(canvasSyncTimerRef.current);
    }
    canvasSyncTimerRef.current = window.setTimeout(() => {
      canvasSyncTimerRef.current = undefined;
      if (suppressCanvasSyncRef.current > 0) return;
      const api = apiRef.current;
      const ws = wsRef.current;
      const last = lastKnownDomainGraphRef.current;
      if (!api || !last || ws?.readyState !== WebSocket.OPEN) return;
      const cmds = diffCanvasToPatchCommands(last, api.getSceneElements(), pendingLocalAddsRef.current);
      if (cmds.length === 0) return;
      for (const c of cmds) {
        if (c.type === "add_node") pendingLocalAddsRef.current.add(c.nodeId);
      }
      console.info(`[aseedo] graph:patch (${cmds.length} command(s))`);
      ws.send(JSON.stringify({ type: "graph:patch", commands: cmds }));
    }, 450);
  }, []);

  const applyGraph = useCallback((graph: DomainGraph) => {
    const api = apiRef.current;
    if (!api) {
      pendingGraphRef.current = graph;
      return;
    }
    pushDomainGraph(api, graph, {
      lastGraphNodeCountRef,
      sketchSeedRef,
      domainLayoutCacheRef,
      lastKnownDomainGraphRef,
      pendingLocalAddsRef,
      suppressCanvasSyncRef
    });
  }, []);

  const setExcalidrawAPI = useCallback((api: ExcalidrawImperativeAPI) => {
    apiRef.current = api;
    const pending = pendingGraphRef.current;
    if (pending) {
      pendingGraphRef.current = null;
      pushDomainGraph(api, pending, {
        lastGraphNodeCountRef,
        sketchSeedRef,
        domainLayoutCacheRef,
        lastKnownDomainGraphRef,
        pendingLocalAddsRef,
        suppressCanvasSyncRef
      });
    }
  }, []);

  const toggleMic = useCallback(() => {
    if (micOn) {
      const prev = micSessionRef.current;
      micSessionRef.current = null;
      setMicOn(false);
      const ws = wsRef.current;
      if (ws?.readyState === WebSocket.OPEN && prev) {
        ws.send(JSON.stringify({ type: "stop", sessionId: prev.id }));
      }
      prev?.media.getTracks().forEach((t) => t.stop());
      void prev?.streamer.close();
      console.info("[aseedo] mic off");
      return;
    }

    const run = async () => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || connection !== "connected") {
        console.warn("[aseedo] WebSocket not ready; start the server for voice.");
        return;
      }
      try {
        const audioContext = new AudioContext();
        const media = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        });
        const audioSessionId = crypto.randomUUID();
        ws.send(JSON.stringify({ type: "audio:start", sessionId: audioSessionId }));
        const streamer = await createAudioStreamer(audioContext, media, (audioBase64) => {
          const w = wsRef.current;
          if (w?.readyState === WebSocket.OPEN) {
            w.send(JSON.stringify({ type: "audio", sessionId: audioSessionId, audio: audioBase64 }));
          }
        });
        micSessionRef.current = { media, streamer, id: audioSessionId };
        setMicOn(true);
        console.info("[aseedo] mic on", { sessionId: audioSessionId });
      } catch (e) {
        console.warn("[aseedo] microphone:", e);
      }
    };
    void run();
  }, [micOn, connection]);

  useEffect(() => {
    let cancelled = false;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const onMessage = (event: MessageEvent) => {
      const result = parseMessage(event.data);
      if (!result.ok) {
        logIfRejectedGraphUpdate(event.data);
        console.warn("[aseedo] ignoring invalid WebSocket message");
        return;
      }
      switch (result.value.type) {
        case "graph:update":
          if (result.value.graph !== undefined) {
            const g = result.value.graph;
            console.info(`[aseedo] graph:update nodes=${g.nodes.length} edges=${g.edges.length}`);
            setClarification(null);
            applyGraph(g);
          }
          break;
        case "agent:status":
          console.info(`[aseedo] agent:status ${result.value.status}`);
          break;
        case "error":
          console.warn(`[aseedo] error: ${result.value.message}`);
          if (result.value.message.startsWith("graph:")) {
            pendingLocalAddsRef.current.clear();
          }
          break;
        case "config": {
          if (typeof result.value.sessionId === "number" && Number.isFinite(result.value.sessionId)) {
            sessionIdRef.current = Math.trunc(result.value.sessionId);
          }
          const te = result.value.transcriptionEngine;
          console.info("[aseedo] config", {
            sessionId: sessionIdRef.current,
            transcriptionEngine: typeof te === "string" ? te : undefined
          });
          break;
        }
        case "transcript:partial":
          if (result.value.text !== undefined) {
            setLiveTranscript(result.value.text);
            console.debug("[aseedo] transcript (partial)", result.value.text);
          }
          break;
        case "transcript:committed": {
          setLiveTranscript("");
          const line = result.value.text?.trim() ?? "";
          if (line.length > 0) {
            console.info("[aseedo] transcript (committed)", line);
          }
          break;
        }
        case "settings":
          console.debug("[aseedo] settings update");
          break;
        case "mode":
          console.info(`[aseedo] mode ${result.value.mode}`);
          break;
        case "cost":
          console.debug("[aseedo] cost", result.value.cost);
          break;
        case "graph:ambiguous":
          console.info(
            `[aseedo] graph:ambiguous ref=${result.value.ref} candidates=${result.value.candidates.length}`
          );
          setClarification({
            ref: result.value.ref,
            correlationId: result.value.correlationId,
            candidates: result.value.candidates
          });
          break;
      }
    };

    const connect = () => {
      if (cancelled) return;
      console.info("[aseedo] WebSocket connecting…");
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;
      ws.addEventListener("open", () => {
        attempt = 0;
        setConnection("connected");
        console.info("[aseedo] WebSocket connected");
      });
      ws.addEventListener("message", onMessage);
      ws.addEventListener("close", () => {
        wsRef.current = null;
        const s = micSessionRef.current;
        if (s) {
          micSessionRef.current = null;
          setMicOn(false);
          s.media.getTracks().forEach((t) => t.stop());
          void s.streamer.close();
          console.info("[aseedo] mic stopped (connection closed)");
        }
        if (cancelled) return;
        console.warn(`[aseedo] WebSocket closed; reconnecting (attempt ${attempt + 1})`);
        setConnection("reconnecting");
        const delay = Math.min(30_000, 300 * 2 ** Math.min(attempt, 12));
        attempt += 1;
        retryTimer = window.setTimeout(connect, delay);
      });
    };

    connect();
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
      if (canvasSyncTimerRef.current !== undefined) {
        window.clearTimeout(canvasSyncTimerRef.current);
      }
      const s = micSessionRef.current;
      micSessionRef.current = null;
      s?.media.getTracks().forEach((t) => t.stop());
      void s?.streamer.close();
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [applyGraph]);

  return (
    <main className="app">
      <section className="canvas-area">
        {liveTranscript.trim().length > 0 ? (
          <p className="live-transcript" aria-live="polite">
            {liveTranscript}
          </p>
        ) : null}
        <div className="excalidraw-host">
          <div className="excalidraw-surface">
            <Excalidraw
              excalidrawAPI={setExcalidrawAPI}
              gridModeEnabled={false}
              onChange={(elements) => {
                scheduleUserSketchPersist(elements);
                if (suppressCanvasSyncRef.current > 0) return;
                queueCanvasSyncToServer();
              }}
            />
          </div>
        </div>
        <button
          type="button"
          className="mic-fab"
          onClick={toggleMic}
          aria-pressed={micOn}
          aria-label={micOn ? "Turn microphone off" : "Turn microphone on"}
          disabled={!micOn && connection !== "connected"}
          title={connection !== "connected" ? "Connect server first" : micOn ? "Mic on" : "Mic off"}
        />
        {clarification ? (
          <ClarificationModal
            prompt={clarification}
            onPick={resolveClarification}
            onDismiss={() => setClarification(null)}
          />
        ) : null}
      </section>
    </main>
  );
}

function parseMessage(input: unknown): ParseResult<Message> {
  const parsed = parseJson(input);
  if (!parsed.ok || !isRecord(parsed.value) || typeof parsed.value.type !== "string") {
    return { ok: false };
  }
  switch (parsed.value.type) {
    case "graph:update":
      if (!("graph" in parsed.value)) {
        return { ok: true, value: { type: "graph:update" } };
      }
      if (!isDomainGraph(parsed.value.graph)) {
        console.error("graph:update failed client validation (isDomainGraph). Payload:", parsed.value.graph);
        return { ok: false };
      }
      return { ok: true, value: { type: "graph:update", graph: parsed.value.graph } };
    case "agent:status":
      return typeof parsed.value.status === "string"
        ? { ok: true, value: { type: "agent:status", status: parsed.value.status } }
        : { ok: false };
    case "error":
      return typeof parsed.value.message === "string"
        ? { ok: true, value: { type: "error", message: parsed.value.message } }
        : { ok: false };
    case "config":
      return {
        ok: true,
        value: {
          type: "config",
          wsPath: typeof parsed.value.wsPath === "string" ? parsed.value.wsPath : undefined,
          sessionId:
            typeof parsed.value.sessionId === "number" && Number.isFinite(parsed.value.sessionId)
              ? Math.trunc(parsed.value.sessionId)
              : undefined,
          transcriptionEngine:
            typeof parsed.value.transcriptionEngine === "string" ? parsed.value.transcriptionEngine : undefined
        }
      };
    case "transcript:partial":
      return {
        ok: true,
        value: {
          type: "transcript:partial",
          text: typeof parsed.value.text === "string" ? parsed.value.text : undefined
        }
      };
    case "transcript:committed":
      return {
        ok: true,
        value: {
          type: "transcript:committed",
          text: typeof parsed.value.text === "string" ? parsed.value.text : undefined
        }
      };
    case "settings":
      return { ok: true, value: { type: "settings", settings: parsed.value.settings } };
    case "mode":
      return typeof parsed.value.mode === "string"
        ? { ok: true, value: { type: "mode", mode: parsed.value.mode } }
        : { ok: false };
    case "cost":
      return { ok: true, value: { type: "cost", cost: parsed.value.cost } };
    case "graph:ambiguous": {
      if (typeof parsed.value.ref !== "string" || typeof parsed.value.correlationId !== "string") {
        return { ok: false };
      }
      const raw = parsed.value.candidates;
      if (!Array.isArray(raw)) {
        return { ok: false };
      }
      const candidates: ClarificationCandidate[] = [];
      for (const item of raw) {
        if (!isRecord(item) || typeof item.id !== "string") continue;
        candidates.push({
          id: item.id,
          name: typeof item.name === "string" ? item.name : item.id,
          kind: typeof item.kind === "string" ? item.kind : "component"
        });
      }
      if (candidates.length === 0) {
        return { ok: false };
      }
      return {
        ok: true,
        value: {
          type: "graph:ambiguous",
          ref: parsed.value.ref,
          correlationId: parsed.value.correlationId,
          candidates
        }
      };
    }
  }
  return { ok: false };
}

function parseJson(input: unknown): ParseResult<unknown> {
  if (typeof input !== "string") {
    return { ok: false };
  }
  try {
    return { ok: true, value: JSON.parse(input) };
  } catch {
    return { ok: false };
  }
}

function isDomainGraph(value: unknown): value is DomainGraph {
  if (!isRecord(value) || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) {
    return false;
  }
  for (const n of value.nodes) {
    if (!isRecord(n) || typeof n.id !== "string") return false;
    const pos = n.position;
    if (!isRecord(pos) || typeof pos.x !== "number" || typeof pos.y !== "number") return false;
    const nType = n.type;
    if (nType !== undefined && typeof nType !== "string") return false;
    const parentId = n.parentId;
    if (parentId !== undefined && typeof parentId !== "string") return false;
    const data = n.data;
    if (!isRecord(data)) return false;
    const label = data.label;
    const nodeType = data.nodeType;
    if (label !== undefined && typeof label !== "string") return false;
    if (nodeType !== undefined && typeof nodeType !== "string") return false;
  }
  for (const e of value.edges) {
    if (!isRecord(e) || typeof e.id !== "string") return false;
    if (typeof e.source !== "string" || typeof e.target !== "string") return false;
    const label = e.label;
    if (label !== undefined && typeof label !== "string") return false;
    const edgeData = e.data;
    if (edgeData !== undefined) {
      if (!isRecord(edgeData)) return false;
      const edgeType = edgeData.edgeType;
      if (edgeType !== undefined && typeof edgeType !== "string") return false;
    }
  }
  return true;
}

function logIfRejectedGraphUpdate(raw: unknown): void {
  if (typeof raw !== "string") return;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return;
  }
  if (!isRecord(v) || v.type !== "graph:update" || !("graph" in v) || v.graph == null) return;
  if (!isDomainGraph(v.graph)) {
    console.error("[aseedo] graph:update rejected: graph failed isDomainGraph check");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(<App />);
}
