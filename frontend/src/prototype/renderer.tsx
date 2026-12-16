// Prototype only: one design model shown at three zoom levels, with request walkthroughs
// that add up a latency budget. Custom SVG renderer, no Excalidraw.
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./renderer.css";
import { glyphDataUrl } from "./glyph-images";
import { EDGES, KIND_COLOR, LEVEL_NAMES, MORPH, NODE, NODES, SCRIPT, TL, WALKS, WORD, clamp, clip, ease, glyphOf, lerp, place, walkState } from "./design-model";
import type { E, Level, N, R, Walk } from "./design-model";

// ---------- app ----------
type Manual = { level: Level; walk?: { id: string; start: number } };

function App() {
  const [scriptNow, setScriptNow] = useState(0);
  const [wall, setWall] = useState(() => performance.now());
  const [playing, setPlaying] = useState(true);
  const [manual, setManual] = useState<Manual | null>(null);
  const [icons, setIcons] = useState<Record<string, string>>({});
  useEffect(() => {
    void Promise.all(NODES.map(async (n) => [n.id, await glyphDataUrl(glyphOf(n), true)] as const)).then((pairs) => {
      setIcons(Object.fromEntries(pairs.filter((x): x is readonly [string, string] => !!x[1])));
    });
  }, []);
  const playingRef = useRef(playing);
  playingRef.current = playing;

  useEffect(() => {
    let raf = 0, last = performance.now();
    const tick = (t: number) => {
      if (playingRef.current) setScriptNow((n) => Math.min(TL.duration, n + (t - last)));
      setWall(t);
      last = t;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Derive what the board shows from the script, unless the user took over.
  let level: Level = 0;
  let walk: { w: Walk; elapsed: number } | null = null;
  if (manual) {
    level = manual.level;
    if (manual.walk) walk = { w: WALKS[manual.walk.id]!, elapsed: wall - manual.walk.start };
  } else {
    let viewAt = -1;
    for (const c of TL.cmds) {
      if (c.t > scriptNow) break;
      if ("view" in c.cmd) { level = c.cmd.view; viewAt = c.t; walk = null; }
      else if (c.t > viewAt) walk = { w: WALKS[c.cmd.walk]!, elapsed: scriptNow - c.t };
    }
  }
  if (walk && (walk.w.level !== level || walk.elapsed < 0)) walk = walk.elapsed < 0 && walk.w.level === level ? { ...walk, elapsed: -1 } : null;

  // Track level changes to morph between layouts.
  const lastLevel = useRef<Level>(level), prevLevel = useRef<Level>(level), changeAt = useRef(-1e9);
  if (level !== lastLevel.current) { prevLevel.current = lastLevel.current; lastLevel.current = level; changeAt.current = wall; }
  const p = clamp((wall - changeAt.current) / MORPH);
  const t = ease(p);
  const from = prevLevel.current;

  const take = (m: Manual) => { setPlaying(false); setManual(m); };
  const runWalk = (id: string) => {
    const w = WALKS[id]!;
    take({ level: w.level, walk: { id, start: wall + (w.level !== level ? MORPH + 150 : 0) } });
  };

  const geo = new Map<string, { r: R; o: number; f: number }>();
  for (const n of NODES) {
    const a = place(from, n), b = place(level, n);
    geo.set(n.id, {
      r: { x: lerp(a.r.x, b.r.x, t), y: lerp(a.r.y, b.r.y, t), w: lerp(a.r.w, b.r.w, t), h: lerp(a.r.h, b.r.h, t) },
      o: lerp(a.o, b.o, t), f: lerp(a.f, b.f, t)
    });
  }

  const ws = walk && walk.elapsed >= 0 && p >= 1 ? walkState(walk.w, walk.elapsed) : null;
  const visited = new Set<string>();
  const activePairs = new Set<string>();
  let packet: { x: number; y: number; async: boolean } | null = null;
  let tag: { id: string; text: string } | null = null;
  if (walk && ws) {
    walk.w.hops.forEach((h, i) => {
      if (i > ws.hop) return;
      const upto = i < ws.hop ? h.path.length : ws.seg + (ws.arrived ? 2 : 1);
      h.path.slice(0, upto).forEach((id) => visited.add(id));
      if (i === ws.hop && !ws.done) {
        const a = h.path[ws.seg]!, b = h.path[ws.seg + 1]!;
        activePairs.add([a, b].sort().join("|"));
        const [x1, y1, x2, y2] = clip(geo.get(a)!.r, geo.get(b)!.r, 0);
        if (!ws.arrived) packet = { x: lerp(x1, x2, ease(ws.segT)), y: lerp(y1, y2, ease(ws.segT)), async: !!h.async };
        else tag = { id: h.path[h.path.length - 1]!, text: h.async ? "async" : `+${h.ms} ms` };
      }
    });
  }

  const edgeLayers: { e: E; o: number }[] = [];
  for (const e of EDGES[level]) edgeLayers.push({ e, o: from === level ? 1 : clamp((p - 0.45) / 0.55) });
  if (from !== level) for (const e of EDGES[from]) edgeLayers.push({ e, o: clamp(1 - p / 0.35) });

  const frames = NODES.filter((n) => geo.get(n.id)!.f > 0.5);
  const plain = NODES.filter((n) => geo.get(n.id)!.f <= 0.5);

  const nodeEl = (n: N) => {
    const g = geo.get(n.id)!;
    if (g.o < 0.01) return null;
    const c = KIND_COLOR[n.kind];
    const vis = visited.has(n.id);
    const zoomable = n.zoomTo !== undefined && n.zoomTo === level + 1 && g.f < 0.5;
    const q = g.r;
    return (
      <g key={n.id} opacity={g.o} className={"r-node" + (zoomable ? " zoomable" : "")}
        style={{ pointerEvents: g.o < 0.6 ? "none" : "auto" }}
        onClick={zoomable ? () => take({ level: n.zoomTo! }) : undefined}>
        <rect x={q.x} y={q.y} width={q.w} height={q.h} rx={lerp(12, 18, g.f)}
          fill={g.f > 0.5 ? "#0e1524" : "#121a29"} fillOpacity={lerp(1, 0.55, g.f)}
          stroke={vis ? "#3b82f6" : c} strokeOpacity={vis ? 1 : lerp(0.6, 0.35, g.f)} strokeWidth={vis ? 2 : 1.25}
          strokeDasharray={g.f > 0.5 ? "6 6" : undefined}
          style={vis && g.f < 0.5 ? { filter: "drop-shadow(0 0 10px rgba(59,130,246,0.55))" } : undefined} />
        {(() => {
          const big = n.kind === "system";
          const s = big ? Math.min(q.h - 40, 92) : Math.min(q.h - 14, 48);
          const icon = icons[n.id];
          const tx = icon ? q.x + 14 + s + 10 : q.x + 12;
          return (
            <g opacity={1 - g.f}>
              {icon && <image href={icon} x={q.x + 12} y={q.y + (q.h - s) / 2} width={s} height={s} preserveAspectRatio="xMidYMid meet" />}
              <text x={tx} y={q.y + q.h / 2 - 12} fontSize={10.5} fill={c} opacity={0.85}>{n.kind}</text>
              <text x={tx} y={q.y + q.h / 2 + 5} fontSize={big ? 20 : 13.5} fontWeight={600} fill="#e5e7eb">{n.label}</text>
              <text x={tx} y={q.y + q.h / 2 + (big ? 24 : 20)} fontSize={11} fill="#7c879a">{n.tech}{zoomable ? " · click to open" : ""}</text>
            </g>
          );
        })()}
        <g opacity={g.f}>
          {icons[n.id] ? <image href={icons[n.id]} x={q.x + 14} y={q.y + 10} width={24} height={24} preserveAspectRatio="xMidYMid meet" /> : <rect x={q.x + 16} y={q.y + 16} width={7} height={7} rx={2} fill={c} />}
          <text x={q.x + 44} y={q.y + 27} fontSize={14} fontWeight={600} fill="#cbd5e1">{n.label}</text>
          <text x={q.x + 44} y={q.y + 43} fontSize={11} fill="#5d6779">{n.frameNote}</text>
        </g>
      </g>
    );
  };

  return (
    <div className="r-shell">
      <div className="r-stage">
        <svg viewBox="0 0 1410 720" preserveAspectRatio="xMidYMid meet">
          <defs>
            <pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#1a2232" /></pattern>
            {[["g", "#56627a"], ["b", "#3b82f6"], ["a", "#3f4a5e"]].map(([k, col]) => (
              <marker key={k} id={`ar-${k}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0,0L8,4L0,8z" fill={col} />
              </marker>
            ))}
          </defs>
          <rect x={-2000} y={-2000} width={6000} height={6000} fill="url(#dots)" />
          {frames.map(nodeEl)}
          {edgeLayers.map(({ e, o }) => {
            const ga = geo.get(e.from)!, gb = geo.get(e.to)!;
            const op = o * Math.min(ga.o, gb.o);
            if (op < 0.01) return null;
            const [x1, y1, x2, y2] = clip(ga.r, gb.r);
            const hot = activePairs.has([e.from, e.to].sort().join("|"));
            const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
            return (
              <g key={e.id} opacity={op}>
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={hot ? "#3b82f6" : e.async ? "#3f4a5e" : "#56627a"} strokeWidth={hot ? 2.4 : 1.4}
                  strokeDasharray={e.async ? "5 5" : undefined} markerEnd={`url(#ar-${hot ? "b" : e.async ? "a" : "g"})`} />
                <text x={mx} y={my - 4} textAnchor="middle" fontSize={11} fill={hot ? "#93c5fd" : "#8b96a8"} className="halo"
                  style={{ paintOrder: "stroke", stroke: "#0a0e16", strokeWidth: 4 }}>{e.label}</text>
                {e.rate && <text x={mx} y={my + 10} textAnchor="middle" fontSize={10} fill="#5d6779" style={{ paintOrder: "stroke", stroke: "#0a0e16", strokeWidth: 4 }}>{e.rate}</text>}
              </g>
            );
          })}
          {plain.map(nodeEl)}
          {packet && (
            <g>
              <circle cx={(packet as { x: number }).x} cy={(packet as { y: number }).y} r={11} fill={(packet as { async: boolean }).async ? "#64748b" : "#3b82f6"} opacity={0.25} />
              <circle cx={(packet as { x: number }).x} cy={(packet as { y: number }).y} r={5.5} fill={(packet as { async: boolean }).async ? "#94a3b8" : "#60a5fa"} />
            </g>
          )}
          {tag && (() => {
            const q = geo.get((tag as { id: string }).id)!.r;
            const text = (tag as { text: string }).text;
            return (
              <g>
                <rect x={q.x + q.w - 62} y={q.y - 14} width={58} height={22} rx={11} fill="#1d4ed8" />
                <text x={q.x + q.w - 33} y={q.y + 1} textAnchor="middle" fontSize={11.5} fontWeight={600} fill="#fff">{text}</text>
              </g>
            );
          })()}
        </svg>
        <nav className="r-crumbs" aria-label="Zoom level">
          {([0, 1, 2] as Level[]).filter((l) => l <= level).map((l) => (
            <span key={l} style={{ display: "contents" }}>
              {l > 0 && <span className="sep">›</span>}
              <button aria-current={l === level ? "true" : undefined} onClick={() => take({ level: l })}>{LEVEL_NAMES[l]}</button>
            </span>
          ))}
        </nav>
        <div className="r-legend">Solid arrows are synchronous, dashed are async. Click a box marked “click to open” to zoom in.</div>
      </div>
      <Rail level={level} walk={walk} ws={ws} onWalk={runWalk} onZoomOut={() => take({ level: Math.max(0, level - 1) as Level })} />
      <div className="r-bar-wrap">
        <Transcript now={manual ? -1 : scriptNow} />
        <div className="r-controls">
          <button onClick={() => { if (manual) { setManual(null); } setPlaying((x) => !x || !!manual); }}>{playing && !manual ? "Pause" : "Play"}</button>
          <button onClick={() => { setManual(null); setScriptNow(0); setPlaying(true); }}>Restart</button>
          <input type="range" min={0} max={TL.duration} value={scriptNow} onChange={(e) => { setManual(null); setScriptNow(Number(e.target.value)); }} />
          <span>{(scriptNow / 1000).toFixed(1)} s</span>
        </div>
      </div>
    </div>
  );
}

function Rail({ level, walk, ws, onWalk, onZoomOut }: {
  level: Level; walk: { w: Walk; elapsed: number } | null; ws: ReturnType<typeof walkState> | null;
  onWalk: (id: string) => void; onZoomOut: () => void;
}) {
  const w = walk?.w;
  const doneHops = w && ws ? w.hops.filter((_, i) => i < ws.hop || (i === ws.hop && ws.arrived)) : [];
  const total = doneHops.filter((h) => !h.async).reduce((s, h) => s + h.ms, 0);
  const full = w ? w.hops.filter((h) => !h.async).reduce((s, h) => s + h.ms, 0) : 0;
  const scale = w ? Math.max(w.budget ?? 0, full) * 1.12 : 1;
  const finished = !!ws?.done;
  const over = w?.budget !== undefined && total > w.budget;
  const palette = ["#3b82f6", "#60a5fa", "#93c5fd", "#2563eb", "#1d4ed8", "#bfdbfe", "#3b82f6"];
  const lastMiss = finished && w?.id === "miss";
  return (
    <aside className="r-rail">
      <h2>URL shortener</h2>
      <p className="r-sub">One model, three zoom levels. Viewing: {LEVEL_NAMES[level]}</p>
      <div className="r-sec">
        <div className="r-sec-title">Ask the board</div>
        <div className="r-btns">
          <button onClick={() => onWalk("hit")}>Walk a redirect</button>
          <button onClick={() => onWalk("miss")}>Cache miss</button>
          <button onClick={() => onWalk("create")}>Create a link</button>
          {level > 0 && <button onClick={onZoomOut}>Zoom out</button>}
        </div>
      </div>
      <div className="r-sec">
        <div className="r-sec-title"><span>Walkthrough</span>{w && <span>{w.title}</span>}</div>
        {!w && <div className="r-empty">Say “walk me through a redirect” and the request moves across the board, adding up its latency.</div>}
        {w && w.hops.map((h, i) => {
          const pending = !ws || i > ws.hop || (i === ws.hop && !ws.arrived);
          return (
            <div key={i} className={"r-hop" + (h.async ? " async" : "") + (pending ? " pending" : "")}>
              <span className="dot" style={{ background: h.async ? "#475569" : palette[i % palette.length] }} />
              <span className="what">{h.label}<span className="where">{h.path.map((id) => NODE[id]!.label).join(" → ")}</span></span>
              <span className="ms">{h.async ? "async" : `${h.ms} ms`}</span>
            </div>
          );
        })}
        {w && (
          <div className="r-budget">
            <div className="r-bar" style={{ position: "relative" }}>
              {doneHops.filter((h) => !h.async).map((h) => {
                const i = w.hops.indexOf(h);
                return <span key={i} style={{ width: `${(h.ms / scale) * 100}%`, background: over ? "#f59e0b" : palette[i % palette.length] }} />;
              })}
              {w.budget !== undefined && <i style={{ position: "absolute", left: `${(w.budget / scale) * 100}%`, top: -3, bottom: -3, width: 2, background: "#e5e7eb" }} />}
            </div>
            <div className="r-budget-row">
              <span><b>{total} ms</b> so far</span>
              {w.budget !== undefined
                ? <span className={over ? "" : "r-ok"} style={over ? { color: "#fbbf24" } : undefined}>{over ? `${total - w.budget} ms over` : `p99 target ${w.budget} ms`}</span>
                : <span style={{ color: "#fbbf24" }}>no target set</span>}
            </div>
            {finished && (w.overGap && over || w.noTargetGap) && (
              <div className="r-req" style={{ marginTop: 12, borderLeft: "3px solid #f59e0b", background: "#1c1708" }}>
                <small style={{ color: "#d4a017" }}>{w.overGap && over ? "Requirement broken on this path" : "Requirement without metric"}</small>
                {w.overGap && over ? w.overGap : w.noTargetGap}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="r-sec">
        <div className="r-sec-title">Requirements</div>
        <div className="r-req">Redirects p99 under 50 ms<small style={lastMiss ? { color: "#fbbf24" } : undefined}>{lastMiss ? "broken on the cache-miss path" : "checked against every walkthrough"}</small></div>
        <div className="r-req">Read heavy, about 100:1<small>sets the ~4k/s vs ~40/s rates on the arrows</small></div>
        <div className="r-req">Create a short link<small>no latency target yet</small></div>
      </div>
    </aside>
  );
}

function Transcript({ now }: { now: number }) {
  if (now < 0) return <div className="r-transcript"><span className="prev">Playback paused. You are driving the board.</span></div>;
  let i = -1;
  TL.utts.forEach((u, k) => { if (u.start <= now) i = k; });
  if (i < 0) return <div className="r-transcript"><span className="prev">Listening…</span></div>;
  const u = TL.utts[i]!;
  const shown = Math.min(u.words.length, Math.floor((now - u.start) / WORD) + 1);
  return (
    <div className="r-transcript">
      <span className="prev">{i > 0 ? SCRIPT[i - 1]!.text : "\u00a0"}</span>
      {u.words.slice(0, shown).join(" ")}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
