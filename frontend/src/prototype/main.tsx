// Prototype only: three flows for how a spoken design lands on Excalidraw.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Excalidraw, convertToExcalidrawElements } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import { SCRIPT, TIMELINE, WORDS, modelAt, type MEdge, type MNode, type Model, type NodeKind } from "./session";
import "./prototype.css";

type VariantId = "follow" | "accept" | "decided";
const VARIANTS: { id: VariantId; name: string }[] = [
  { id: "follow", name: "Follows you" },
  { id: "accept", name: "Tab to accept" },
  { id: "decided", name: "Decided only" }
];

const STYLE: Record<NodeKind, { stroke: string; bg: string }> = {
  client: { stroke: "#4a6fa5", bg: "#eef4fc" },
  gateway: { stroke: "#b45309", bg: "#fffbeb" },
  service: { stroke: "#496684", bg: "#ffffff" },
  database: { stroke: "#2f6b58", bg: "#e8f7f0" },
  cache: { stroke: "#c92a2a", bg: "#fff5f5" },
  queue: { stroke: "#7048e8", bg: "#f3f0ff" },
  worker: { stroke: "#2b8a3e", bg: "#ebfbee" }
};
const KIND_LABEL: Record<NodeKind, string> = {
  client: "client", gateway: "gateway", service: "service", database: "database", cache: "cache", queue: "queue", worker: "worker"
};

const NW = 170, NH = 76, COL = 250, ROW = 170;
const pos = (n: MNode) => ({ x: n.col * COL, y: n.row * ROW });
const FRESH_MS = 1500;
const FADE_MS = 700;

function visibleNode(n: MNode, now: number, v: VariantId) {
  if (n.status === "revoked") return now - (n.revokedAt ?? 0) < FADE_MS;
  if (v === "decided" && n.status === "proposed") return false;
  return true;
}

function sceneFor(m: Model, now: number, v: VariantId): ExcalidrawElementSkeleton[] {
  const out: ExcalidrawElementSkeleton[] = [];
  const shown = new Set<string>();
  for (const n of m.nodes.values()) {
    if (!visibleNode(n, now, v)) continue;
    shown.add(n.id);
    const { x, y } = pos(n);
    const s = STYLE[n.kind];
    const fresh = n.status !== "revoked" && now - n.changedAt < FRESH_MS;
    const fade = n.status === "revoked" ? Math.max(0, 1 - (now - (n.revokedAt ?? 0)) / FADE_MS) : 1;
    const opacity = Math.round((n.status === "proposed" ? 70 : 100) * fade / 10) * 10;
    out.push({
      type: n.kind === "database" ? "ellipse" : "rectangle",
      id: n.id, x, y, width: NW, height: NH,
      strokeColor: fresh ? "#1c7ed6" : s.stroke,
      backgroundColor: n.status === "proposed" ? "transparent" : s.bg,
      fillStyle: "solid",
      strokeWidth: fresh ? 3 : 2,
      strokeStyle: n.status === "proposed" ? "dashed" : "solid",
      roughness: 1,
      opacity,
      roundness: n.kind === "database" ? null : { type: 3 },
      label: { text: n.label, fontSize: 20, strokeColor: n.status === "revoked" ? "#adb5bd" : "#1e1e1e" }
    } as ExcalidrawElementSkeleton);
    out.push({
      type: "text", id: `${n.id}__kind`, x: x + 4, y: y - 22,
      text: KIND_LABEL[n.kind] + (n.status === "proposed" ? " · proposed" : ""),
      fontSize: 14, strokeColor: "#868e96", opacity
    } as ExcalidrawElementSkeleton);
    if (n.status === "revoked") {
      out.push({ type: "line", id: `${n.id}__x`, x: x + 10, y: y + NH / 2, points: [[0, 0], [NW - 20, 0]], strokeColor: "#e03131", strokeWidth: 2, opacity } as ExcalidrawElementSkeleton);
    }
    if (n.status === "revoked") continue;
    const notes: string[] = [];
    for (const d of m.decisions) if (d.about === n.id) notes.push(d.text.replace(/^.*? over /, "chose over ") );
    for (const l of m.later) if (l.about === n.id) notes.push(`later: ${l.text}`);
    notes.forEach((t, i) => out.push({ type: "text", id: `${n.id}__note${i}`, x: x + 4, y: y + NH + 6 + i * 20, text: t, fontSize: 14, strokeColor: "#868e96" } as ExcalidrawElementSkeleton));
    const gap = m.gaps.find((g) => g.open && g.about === n.id);
    if (gap && v !== "decided") {
      out.push({ type: "ellipse", id: `${n.id}__gap`, x: x + NW - 14, y: y - 14, width: 28, height: 28, strokeColor: "#f08c00", backgroundColor: "#ffec99", fillStyle: "solid", strokeWidth: 2, roughness: 0, label: { text: "?", fontSize: 16, strokeColor: "#9c6500" } } as ExcalidrawElementSkeleton);
    }
  }
  for (const e of m.edges.values()) {
    if (!shown.has(e.from) || !shown.has(e.to)) continue;
    if (!visibleEdge(e, now, v)) continue;
    const a = pos(m.nodes.get(e.from)!), b = pos(m.nodes.get(e.to)!);
    const fresh = e.status !== "revoked" && now - e.changedAt < FRESH_MS;
    const fade = e.status === "revoked" ? Math.max(0, 1 - (now - (e.revokedAt ?? 0)) / FADE_MS) : 1;
    const [sx, sy, tx, ty] = clip(a, m.nodes.get(e.from)!.kind, b, m.nodes.get(e.to)!.kind);
    out.push({
      type: "arrow", id: e.id, x: sx, y: sy, width: tx - sx, height: ty - sy,
      points: [[0, 0], [tx - sx, ty - sy]],
      strokeColor: fresh ? "#1c7ed6" : e.status === "revoked" ? "#e03131" : "#495057",
      strokeWidth: fresh ? 2.5 : 1.5,
      strokeStyle: e.status === "proposed" ? "dashed" : "solid",
      opacity: Math.round((e.status === "proposed" ? 70 : 100) * fade / 10) * 10,
      label: { text: e.label, fontSize: 14, strokeColor: "#495057" }
    } as ExcalidrawElementSkeleton);
  }
  return out;
}

/** Arrow endpoints on each shape's border, so arrows meet boxes instead of crossing labels. */
function clip(a: { x: number; y: number }, ak: NodeKind, b: { x: number; y: number }, bk: NodeKind): [number, number, number, number] {
  const ax = a.x + NW / 2, ay = a.y + NH / 2, bx = b.x + NW / 2, by = b.y + NH / 2;
  const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
  const reach = (k: NodeKind) => {
    const hw = NW / 2, hh = NH / 2;
    const t = k === "database"
      ? 1 / Math.sqrt((dx / hw) ** 2 + (dy / hh) ** 2)
      : Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
    return t * len + 8;
  };
  const r1 = reach(ak), r2 = reach(bk);
  return [ax + (dx / len) * r1, ay + (dy / len) * r1, bx - (dx / len) * r2, by - (dy / len) * r2];
}

function visibleEdge(e: MEdge, now: number, v: VariantId) {
  if (e.status === "revoked") return now - (e.revokedAt ?? 0) < FADE_MS;
  if (v === "decided" && e.status === "proposed") return false;
  return true;
}

function Rail({ m, now, v }: { m: Model; now: number; v: VariantId }) {
  const fresh = (t: number) => (now - t < FRESH_MS ? " fresh" : "");
  const open = m.gaps.filter((g) => g.open).slice(0, 3);
  const closed = m.gaps.filter((g) => !g.open && now - g.changedAt < 2500);
  return (
    <aside className="p-rail">
      <h2>{m.context ?? "Listening…"}</h2>
      <p className="p-sub">{m.context ? "What you're designing" : "Say what you're designing"}</p>
      <div className="p-sec">
        <div className="p-sec-title">Requirements</div>
        {m.reqs.length === 0 && <div className="p-empty">None yet. Requirements land here as you say them.</div>}
        {m.reqs.map((r) => (
          <div key={r.id} className={"p-item" + fresh(r.changedAt)}>
            {r.text}
            {r.quality && (r.metric ? <span className="ok"> · {r.metric}</span> : <span className="warn"> · no target yet</span>)}
            <span className="q">“{WORDS[r.utt]!.slice(r.span[0], r.span[1] + 1).join(" ")}”</span>
          </div>
        ))}
      </div>
      <div className="p-sec">
        <div className="p-sec-title">Decisions</div>
        {m.decisions.length === 0 && <div className="p-empty">None yet.</div>}
        {m.decisions.map((d) => (
          <div key={d.id} className={"p-item" + fresh(d.changedAt)}>
            {d.text}
            <span className="q">because “{d.because}”</span>
          </div>
        ))}
      </div>
      {v !== "decided" && (
        <div className="p-sec">
          <div className="p-sec-title">Open questions (at most 3)</div>
          {open.length === 0 && closed.length === 0 && <div className="p-empty">Nothing missing so far.</div>}
          {[...open, ...closed].map((g) => (
            <div key={g.id} className={"p-item p-gap" + (g.open ? "" : " closed")}>
              <span className="rule">{g.rule}</span>
              {g.text}
            </div>
          ))}
        </div>
      )}
      {m.later.length > 0 && (
        <div className="p-sec">
          <div className="p-sec-title">Deferred</div>
          {m.later.map((l) => <div key={l.id} className="p-item">{l.text}</div>)}
        </div>
      )}
    </aside>
  );
}

function Transcript({ m, now }: { m: Model; now: number }) {
  const words = WORDS[m.utt] ?? [];
  const src = m.lastSpan && m.lastSpan.utt === m.utt && now - m.lastSpan.at < FRESH_MS ? m.lastSpan.span : null;
  let prev = "";
  for (let i = m.utt - 1; i >= 0; i--) if (WORDS[i]!.length) { prev = SCRIPT[i]!.text; break; }
  const silent = words.length === 0 || (m.wordsShown >= words.length && now > 0);
  return (
    <div className="p-transcript">
      <span className="prev">{prev}</span>
      {words.length === 0 ? (
        <span className="silence">(pause)</span>
      ) : (
        words.slice(0, m.wordsShown).map((w, i) => (
          <span key={i}>
            <span className={"w" + (src && i >= src[0] && i <= src[1] ? " src" : "")}>{w}</span>{" "}
          </span>
        ))
      )}
      {silent && words.length > 0 && null}
    </div>
  );
}

function Board({ v, runId }: { v: VariantId; runId: number }) {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const lastSig = useRef("");
  const framed = useRef(false);

  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now();
    const tick = (t: number) => {
      setNow((n) => Math.min(TIMELINE.duration, n + (t - last) * speed));
      last = t;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, runId]);

  const m = modelAt(now, { autoSettle: v !== "accept", accepted, dismissed });
  const pending = [...m.nodes.values(), ...m.edges.values()].filter((x) => x.status === "proposed").map((x) => x.id);

  useEffect(() => {
    if (v !== "accept") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab" && pending.length) { e.preventDefault(); e.stopPropagation(); setAccepted((s) => new Set([...s, ...pending])); }
      else if (e.key === "Escape" && pending.length) { e.preventDefault(); e.stopPropagation(); setDismissed((s) => new Set([...s, ...pending])); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [v, pending.join(",")]);

  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    const sk = sceneFor(m, now, v);
    const sig = JSON.stringify(sk);
    if (sig === lastSig.current) return;
    lastSig.current = sig;
    try {
      api.updateScene({ elements: convertToExcalidrawElements(sk, { regenerateIds: false }) });
    } catch (err) {
      console.error("[prototype] scene failed", err);
    }
    if (!framed.current) {
      // Frame once on the final layout, then never move the camera again.
      framed.current = true;
      const full = modelAt(TIMELINE.duration, { autoSettle: true, accepted: new Set(), dismissed: new Set() });
      const ghost = convertToExcalidrawElements(sceneFor(full, TIMELINE.duration, "follow"), { regenerateIds: false });
      api.scrollToContent(ghost, { fitToContent: true, animate: false });
    }
  });

  return (
    <div className="p-shell">
      <div className="p-canvas">
        <Excalidraw
          excalidrawAPI={(api) => { apiRef.current = api; }}
          zenModeEnabled
          initialData={{ appState: { viewBackgroundColor: "#ffffff", currentItemFontFamily: 1 } }}
          UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, toggleTheme: false } }}
        />
      </div>
      <Rail m={m} now={now} v={v} />
      <div className="p-bar">
        <Transcript m={m} now={now} />
        <div className="p-controls">
          <button onClick={() => setPlaying((p) => !p)}>{playing ? "Pause" : "Play"}</button>
          <button onClick={() => setSpeed((s) => (s === 1 ? 2 : s === 2 ? 0.5 : 1))}>{speed}×</button>
          <input type="range" min={0} max={TIMELINE.duration} value={now} onChange={(e) => { setNow(Number(e.target.value)); lastSig.current = ""; }} />
          <span>{(now / 1000).toFixed(1)} s</span>
          {v === "accept" && pending.length > 0 && (
            <span className="p-hint"><span className="p-kbd">Tab</span> accept {pending.length} · <span className="p-kbd">Esc</span> dismiss</span>
          )}
        </div>
      </div>
    </div>
  );
}

function App() {
  const initial = Math.min(VARIANTS.length, Math.max(1, parseInt(new URLSearchParams(location.search).get("v") ?? "1", 10) || 1)) - 1;
  const [cur, setCur] = useState(initial);
  const [runId, setRunId] = useState(0);
  const navRef = useRef<HTMLElement>(null);
  const hlRef = useRef<HTMLSpanElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const select = (i: number) => {
    if (i < 0 || i >= VARIANTS.length) return;
    setCur(i);
    setRunId((r) => r + 1);
    const url = new URL(location.href);
    url.searchParams.set("v", String(i + 1));
    history.replaceState(null, "", url);
  };

  useLayoutEffect(() => {
    const el = itemRefs.current[cur], hl = hlRef.current;
    if (!el || !hl) return;
    hl.style.width = el.offsetWidth + "px";
    hl.style.transform = `translateX(${el.offsetLeft}px)`;
  }, [cur]);
  useEffect(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => navRef.current?.setAttribute("data-ready", "")));
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const n = parseInt(e.key, 10);
      if (n >= 1 && n <= VARIANTS.length) select(n - 1);
      else if (e.key === "ArrowRight") setCur((c) => { const i = (c + 1) % VARIANTS.length; setTimeout(() => select(i)); return c; });
      else if (e.key === "ArrowLeft") setCur((c) => { const i = (c - 1 + VARIANTS.length) % VARIANTS.length; setTimeout(() => select(i)); return c; });
      else if (e.key === "r" || e.key === "R") setRunId((r) => r + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <Board key={`${cur}-${runId}`} v={VARIANTS[cur]!.id} runId={runId} />
      <nav ref={navRef} className="proto-picker" data-position="top" aria-label="Prototype variants">
        <span ref={hlRef} className="proto-picker-highlight" aria-hidden="true" />
        {VARIANTS.map((x, i) => (
          <button
            key={x.id}
            ref={(el) => { itemRefs.current[i] = el; }}
            className="proto-picker-item"
            data-active={i === cur ? "" : undefined}
            aria-current={i === cur ? "true" : undefined}
            onClick={() => select(i)}
          >
            {x.name}
          </button>
        ))}
        <span className="proto-picker-divider" aria-hidden="true" />
        <button className="proto-picker-item proto-picker-replay" aria-label="Replay animation (R)" onClick={() => setRunId((r) => r + 1)}>↻</button>
      </nav>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
