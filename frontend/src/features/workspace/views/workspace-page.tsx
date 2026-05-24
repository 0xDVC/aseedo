import { useCallback, useEffect, useRef, useState } from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI, NormalizedZoomValue } from "@excalidraw/excalidraw/types";
import { useMicSession } from "../../audio/hooks/use-mic-session";
import { AudioControls } from "../../audio/views/audio-controls";
import {
  isLoopbackDeviceName,
  loadSidecarDevice,
  resolveSidecarDeviceSelection,
  resolveVoiceSidecarDevice,
  saveSidecarDevice
} from "../../audio/services/audio-input";
import { fetchSidecarDevices } from "../../audio/services/sidecar-devices";
import { pushDomainGraph } from "../../canvas/services/push-domain-graph";
import { scheduleUserSketchPersist } from "../../canvas/services/user-sketch-persist";
import { ClarificationModal } from "../../clarification/views/clarification-modal";
import type { ClarificationPrompt } from "../../clarification/types";
import { logIfRejectedGraphUpdate, parseWsMessage } from "../../session/services/ws-messages";
import { diffCanvasToPatchCommands } from "../../../shared/canvas/canvas-graph-sync";
import type { DomainGraph } from "../../../shared/domain/domain-graph";
import { installAseedoDevTools } from "../../../shared/dev/graph-dev-tools";
import { emptyCostSummary, type CostSummary } from "../../../shared/cost/types";
import { UsageMonitor } from "../../usage/views/usage-monitor";

const CANVAS_ZOOM_100 = 1 as NormalizedZoomValue;

export function WorkspacePage() {
  useEffect(() => {
    void fetchSidecarDevices().then((list) => {
      if (!list) return;
      const devices = [...list.devices];
      setSidecarCaptureDevices(devices);
      const saved = loadSidecarDevice()?.trim() ?? "";
      const pick =
        saved && devices.includes(saved)
          ? saved
          : resolveVoiceSidecarDevice("", devices, list.recommendedVoice);
      if (pick) {
        saveSidecarDevice(pick);
        setSidecarDevice(pick);
      }
    });
  }, []);

  useEffect(() => {
    console.info(
      "[aseedo] status, transcript, and graph events log here (prefix [aseedo]); inspect graph: __aseedo.print()"
    );
    installAseedoDevTools(() => lastKnownDomainGraphRef.current);
  }, []);

  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const pendingGraphRef = useRef<DomainGraph | null>(null);
  const sessionIdRef = useRef(1);
  const wsRef = useRef<WebSocket | null>(null);
  const sidecarAvailableRef = useRef(false);
  const [connection, setConnection] = useState<"connecting" | "connected" | "reconnecting">("connecting");
  const [audioPanelOpen, setAudioPanelOpen] = useState(false);
  const [sidecarDevice, setSidecarDevice] = useState("");
  const [sidecarCaptureDevices, setSidecarCaptureDevices] = useState<string[]>([]);
  const [sidecarAvailable, setSidecarAvailable] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [designContext, setDesignContext] = useState<DomainGraph["context"]>(undefined);
  const [clarification, setClarification] = useState<ClarificationPrompt | null>(null);
  const [usage, setUsage] = useState<CostSummary>(emptyCostSummary);
  const [agentStatus, setAgentStatus] = useState<string>("idle");
  const [usagePanelCollapsed, setUsagePanelCollapsed] = useState(false);

  const { micOn, toggleMic, clearMicLocal } = useMicSession({
    wsRef,
    connection,
    sidecarDevice,
    sidecarCaptureDevices,
    sidecarAvailableRef
  });

  const lastGraphNodeCountRef = useRef(0);
  const lastGraphSignatureRef = useRef<string | null>(null);
  const sketchSeedRef = useRef<OrderedExcalidrawElement[] | null | "init">("init");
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
    setDesignContext(graph.context);
    const api = apiRef.current;
    if (!api) {
      pendingGraphRef.current = graph;
      return;
    }
    pushDomainGraph(api, graph, {
      lastGraphNodeCountRef,
      lastGraphSignatureRef,
      sketchSeedRef,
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
        lastGraphSignatureRef,
        sketchSeedRef,
        lastKnownDomainGraphRef,
        pendingLocalAddsRef,
        suppressCanvasSyncRef
      });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const onMessage = (event: MessageEvent) => {
      const result = parseWsMessage(event.data);
      if (!result.ok) {
        logIfRejectedGraphUpdate(event.data);
        console.warn("[aseedo] ignoring invalid WebSocket message");
        return;
      }
      switch (result.value.type) {
        case "graph:update":
          if (result.value.graph !== undefined) {
            const g = result.value.graph;
            const nodeSummary = g.nodes
              .map((n) => `${n.id}${n.data.label ? ` (${n.data.label})` : ""}`)
              .join(" · ");
            const edgeSummary = g.edges.map((e) => `${e.source}→${e.target}`).join(", ");
            console.info(
              `[aseedo] graph:update nodes=${g.nodes.length} edges=${g.edges.length}${
                nodeSummary ? ` [${nodeSummary}]` : ""
              }${edgeSummary ? ` | ${edgeSummary}` : ""}`
            );
            console.debug("[aseedo] graph payload", g);
            setClarification(null);
            applyGraph(g);
          }
          break;
        case "agent:status":
          setAgentStatus(result.value.status);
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
          const cfg = result.value;
          const sidecar = cfg.audioCaptureSidecarAvailable === true;
          sidecarAvailableRef.current = sidecar;
          setSidecarAvailable(sidecar);
          const loopback = cfg.recommendedLoopbackDevice?.trim();
          const voice = cfg.recommendedSidecarDevice?.trim();
          const devices = cfg.sidecarCaptureDevices;
          if (devices && devices.length > 0) {
            const names = [...devices];
            setSidecarCaptureDevices(names);
            setSidecarDevice((prev) => {
              const pick = resolveSidecarDeviceSelection(prev, names, voice);
              if (pick && pick !== prev.trim()) {
                saveSidecarDevice(pick);
              }
              return pick || prev;
            });
          }
          const te = cfg.transcriptionEngine;
          console.info("[aseedo] config", {
            sessionId: sessionIdRef.current,
            transcriptionEngine: typeof te === "string" ? te : undefined,
            audioCaptureSidecarAvailable: sidecar,
            recommendedLoopbackDevice: loopback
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
          setUsage(result.value.cost);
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
        clearMicLocal();
        console.info("[aseedo] mic stopped (connection closed)");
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
      clearMicLocal();
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [applyGraph, clearMicLocal]);

  return (
    <main className="app">
      <section className="canvas-area">
        {designContext?.name ? (
          <p className="design-context" title={designContext.description ?? undefined}>
            <span className="design-context-label">Designing</span>
            <span className="design-context-name">{designContext.name}</span>
            {designContext.domain ? (
              <span className="design-context-domain">{designContext.domain}</span>
            ) : null}
          </p>
        ) : null}
        {liveTranscript.trim().length > 0 ? (
          <p className="live-transcript" aria-live="polite">
            {liveTranscript}
          </p>
        ) : micOn && isLoopbackDeviceName(sidecarDevice) ? (
          <p className="live-transcript live-transcript--hint" aria-live="polite">
            Listening on <strong>{sidecarDevice}</strong> (system audio only). BlackHole does not
            hear your voice — set Mac <strong>Sound → Output</strong> to BlackHole and play audio,
            or turn the mic off and pick <strong>MacBook Pro Microphone</strong> for speech.
          </p>
        ) : null}
        <UsageMonitor
          summary={usage}
          agentStatus={agentStatus}
          collapsed={usagePanelCollapsed}
          onToggleCollapsed={() => setUsagePanelCollapsed((c) => !c)}
        />
        <div className="excalidraw-host">
          <div className="excalidraw-surface">
            <Excalidraw
              excalidrawAPI={setExcalidrawAPI}
              initialData={{
                appState: {
                  zoom: { value: CANVAS_ZOOM_100 }
                }
              }}
              gridModeEnabled={false}
              onChange={(elements) => {
                scheduleUserSketchPersist(elements);
                if (suppressCanvasSyncRef.current > 0) return;
                queueCanvasSyncToServer();
              }}
            />
          </div>
        </div>
        <AudioControls
          micOn={micOn}
          connection={connection}
          audioPanelOpen={audioPanelOpen}
          onTogglePanel={() => setAudioPanelOpen((o) => !o)}
          sidecarDevice={sidecarDevice}
          onSidecarDeviceChange={setSidecarDevice}
          sidecarCaptureDevices={sidecarCaptureDevices}
          sidecarAvailable={sidecarAvailable}
          onToggleMic={toggleMic}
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
