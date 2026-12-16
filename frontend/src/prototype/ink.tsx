// Prototype only: the same design model, drawn like an Excalidraw whiteboard. No panels:
// requirements, latency tallies, and gap questions are pen notes on the board, and controls
// stay hidden until the pointer reaches the bottom edge.
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { glyphDataUrl } from "./glyph-images";
import { EDGES, MORPH, NODE, NODES, SCRIPT, TL, WALKS, WORD, clamp, clip, ease, glyphOf, lerp, place, walkState } from "./design-model";
import type { Level, R, Walk } from "./design-model";
import { Arrow, BLUE, GRAY, GREEN, Hand, INK, Note, ORANGE, Paths, RED, beside, gen, k, rp, seedOf } from "./ink-kit";

const LEVEL_WORDS = ["the big picture", "url shortener", "link service"];

// ---------- app ----------
type Manual = { level: Level; walk?: { id: string; start: number } };

function App() {
  const [scriptNow, setScriptNow] = useState(0);
  const [wall, setWall] = useState(() => performance.now());
  const [playing, setPlaying] = useState(true);
  const [manual, setManual] = useState<Manual | null>(null);
  const [icons, setIcons] = useState<Record<string, string>>({});
  const playingRef = useRef(playing);
  playingRef.current = playing;

  useEffect(() => {
    void Promise.all(NODES.map(async (n) => [n.id, await glyphDataUrl(glyphOf(n), false)] as const)).then((pairs) =>
      setIcons(Object.fromEntries(pairs.filter((x): x is readonly [string, string] => !!x[1]))));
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
  if (walk && walk.w.level !== level) walk = null;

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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === " ") { e.preventDefault(); setManual(null); setPlaying((x) => !x); }
      else if (e.key === "w") runWalk("hit");
      else if (e.key === "m") runWalk("miss");
      else if (e.key === "c") runWalk("create");
      else if (e.key === "Escape") take({ level: Math.max(0, level - 1) as Level });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const geo = new Map<string, { r: R; o: number; f: number }>();
  for (const n of NODES) {
    const a = place(from, n), b = place(level, n);
    geo.set(n.id, {
      r: { x: lerp(a.r.x, b.r.x, t), y: lerp(a.r.y, b.r.y, t), w: lerp(a.r.w, b.r.w, t), h: lerp(a.r.h, b.r.h, t) },
      o: lerp(a.o, b.o, t), f: lerp(a.f, b.f, t)
    });
  }

  // What the eye sees: a glyph with its name under it. Arrows and circles hug this, not the layout box.
  const look = new Map<string, { r: R; s: number; iy: number; ly: number; cx: number; big: boolean }>();
  for (const n of NODES) {
    const q = geo.get(n.id)!.r, big = n.kind === "system";
    const s = big ? 96 : Math.min(q.h - 6, 52), cx = q.x + q.w / 2, iy = q.y + (big ? 8 : -6), ly = iy + s + (big ? 30 : 20);
    const w = Math.max(s, n.label.length * (big ? 13 : 9.5)) + 20;
    const vis = { x: cx - w / 2, y: iy - 8, w, h: ly + 10 - (iy - 8) };
    const f = geo.get(n.id)!.f;
    look.set(n.id, { r: f > 0.5 ? q : vis, s, iy, ly, cx, big });
  }
  const at = (id: string) => look.get(id)!.r;

  const ws = walk && walk.elapsed >= 0 && p >= 1 ? walkState(walk.w, walk.elapsed) : null;
  const visited = new Set<string>();
  const hot = new Set<string>();
  let packet: { x: number; y: number; async: boolean } | null = null;
  const jots = new Map<string, { x: number; y: number; anchor: "start" | "middle" | "end"; text: string; async: boolean }>();
  let total = 0;
  if (walk && ws) {
    walk.w.hops.forEach((h, i) => {
      if (i > ws.hop) return;
      const complete = i < ws.hop || ws.arrived;
      const upto = i < ws.hop ? h.path.length : ws.seg + (ws.arrived ? 2 : 1);
      h.path.slice(0, upto).forEach((id) => visited.add(id));
      if (complete) {
        if (!h.async) total += h.ms;
        // Tally on the edge the hop used last; a return trip adds to the same note.
        const ia = h.path[h.path.length - 2]!, ib = h.path[h.path.length - 1]!;
        const [x1, y1, x2, y2] = clip(at(ia), at(ib), 10);
        const key = [ia, ib].sort().join("|"), prev = jots.get(key);
        const text = h.async ? "async" : `${h.ms}ms`;
        jots.set(key, prev
          ? { ...prev, text: `${prev.text.replace("ms", "")} + ${text}` }
          : { ...beside(x1, y1, x2, y2, -1), text, async: !!h.async });
      }
      if (i === ws.hop && !ws.done && !ws.arrived) {
        const a = h.path[ws.seg]!, b = h.path[ws.seg + 1]!;
        hot.add([a, b].sort().join("|"));
        const [x1, y1, x2, y2] = clip(at(a), at(b), 4);
        packet = { x: lerp(x1, x2, ease(ws.segT)), y: lerp(y1, y2, ease(ws.segT)), async: !!h.async };
      }
    });
  }
  const over = !!(walk && ws?.done && walk.w.budget !== undefined && total > walk.w.budget);
  const missBroken = !!(walk?.w.id === "miss" && ws?.done);

  const edgeLayers: { id: string; from: string; to: string; label: string; async?: boolean; o: number }[] = [];
  for (const e of EDGES[level]) edgeLayers.push({ ...e, o: from === level ? 1 : clamp((p - 0.45) / 0.55) });
  if (from !== level) for (const e of EDGES[from]) edgeLayers.push({ ...e, o: clamp(1 - p / 0.35) });

  // Transcript subtitle: fades two seconds after the speaker stops.
  let sub = "", subO = 0;
  if (!manual) {
    let i = -1;
    TL.utts.forEach((u, j) => { if (u.start <= scriptNow) i = j; });
    if (i >= 0) {
      const u = TL.utts[i]!;
      const shown = Math.min(u.words.length, Math.floor((scriptNow - u.start) / WORD) + 1);
      sub = u.words.slice(0, shown).join(" ");
      const end = u.start + u.words.length * WORD;
      subO = clamp(1 - (scriptNow - end - 2000) / 600);
    }
  }

  const lastHop = walk && walk.w.hops[walk.w.hops.length - 1];
  const endNode = lastHop ? at(lastHop.path[lastHop.path.length - 1]!) : null;

  return (
    <>
      <div className="ink-stage">
        <svg viewBox="-20 -110 1450 880" preserveAspectRatio="xMidYMid meet">
          {/* where you are, handwritten */}
          <g>
            {([0, 1, 2] as Level[]).filter((l) => l <= level).map((l, i) => (
              <Hand key={l} x={i === 0 ? 0 : [0, 150, 315][i]!} y={-70} size={17} color={l === level ? INK : GRAY}
                className="ink-crumb" onClick={() => take({ level: l })}>{(i > 0 ? "› " : "") + LEVEL_WORDS[l]}</Hand>
            ))}
          </g>
          {/* requirements, jotted top right */}
          <g>
            <Hand x={1420} y={-78} anchor="end" size={15} color={missBroken ? RED : INK}>redirects &lt; 50ms p99{missBroken ? "  ✗" : ""}</Hand>
            <Hand x={1420} y={-56} anchor="end" size={15}>~100 reads : 1 write</Hand>
            <Hand x={1420} y={-34} anchor="end" size={15} color={GRAY}>create: no target yet</Hand>
          </g>

          {/* frames */}
          {NODES.map((n) => {
            const g = geo.get(n.id)!;
            if (g.o < 0.01 || g.f < 0.01) return null;
            const q = g.r;
            const ps = rp(`fr${n.id}${k(q.x, q.y, q.w, q.h)}`, () => gen.rectangle(q.x, q.y, q.w, q.h, { seed: seedOf(n.id), stroke: GRAY, strokeWidth: 1.2, roughness: 1.3, strokeLineDash: [9, 9] }));
            return (
              <g key={`f${n.id}`} opacity={g.o * g.f}>
                <Paths ps={ps} />
                {icons[n.id] && <image href={icons[n.id]} x={q.x + 14} y={q.y + 12} width={30} height={30} preserveAspectRatio="xMidYMid meet" />}
                <Hand x={q.x + 52} y={q.y + 34} size={20}>{n.label}</Hand>
              </g>
            );
          })}

          {/* arrows */}
          {edgeLayers.map((e) => {
            const ga = geo.get(e.from)!, gb = geo.get(e.to)!;
            const o = e.o * Math.min(ga.o, gb.o) * (1 - Math.max(ga.f, gb.f) * 0.999);
            if (o < 0.02) return null;
            const [x1, y1, x2, y2] = clip(at(e.from), at(e.to), 10);
            const isHot = hot.has([e.from, e.to].sort().join("|"));
            return (
              <g key={e.id} opacity={o}>
                <Arrow id={e.id} x1={x1} y1={y1} x2={x2} y2={y2} color={isHot ? BLUE : INK} dashed={e.async} width={isHot ? 2 : 1.3} />
                {(() => { const b = beside(x1, y1, x2, y2, 1); return <Hand x={b.x} y={b.y} size={14} color={isHot ? BLUE : GRAY} anchor={b.anchor}>{e.label}</Hand>; })()}
              </g>
            );
          })}

          {/* things: a glyph with its name under it, no boxes */}
          {NODES.map((n) => {
            const g = geo.get(n.id)!;
            const o = g.o * (1 - g.f);
            if (o < 0.01) return null;
            const q = g.r;
            const { s, cx, iy, ly, big, r: v } = look.get(n.id)!;
            const zoomable = n.zoomTo === level + 1;
            // Visited things get a quick pen underline, the way you'd tick them off while talking.
            const mark = visited.has(n.id)
              ? rp(`v${n.id}${k(v.x, ly)}`, () => gen.line(v.x + 8, ly + 9, v.x + v.w - 8, ly + 7, { seed: seedOf(n.id) + 3, stroke: BLUE, strokeWidth: 2.2, roughness: 1.6, bowing: 2 }))
              : null;
            return (
              <g key={n.id} opacity={o} className={zoomable ? "ink-zoom" : undefined} onClick={zoomable ? () => take({ level: n.zoomTo! }) : undefined}
                style={{ pointerEvents: o < 0.6 ? "none" : "auto" }}>
                <rect x={q.x} y={q.y - 10} width={q.w} height={q.h + 30} fill="transparent" />
                {icons[n.id] && <image href={icons[n.id]} x={cx - s / 2} y={iy} width={s} height={s} preserveAspectRatio="xMidYMid meet" />}
                <Hand x={cx} y={ly} size={big ? 24 : 17} anchor="middle">{n.label}</Hand>
                {mark && <Paths ps={mark} />}
              </g>
            );
          })}

          {/* the walkthrough, in blue pen */}
          {[...jots.values()].map((j, i) => <Hand key={i} x={j.x} y={j.y} size={15} color={j.async ? GRAY : BLUE} anchor={j.anchor}>{j.text}</Hand>)}
          {packet && <circle cx={(packet as { x: number }).x} cy={(packet as { y: number }).y} r={6} fill={(packet as { async: boolean }).async ? GRAY : BLUE} />}
          {walk && ws?.done && endNode && (
            <Hand x={endNode.x + endNode.w / 2} y={endNode.y + endNode.h + 26} size={20} anchor="middle" color={over ? RED : walk.w.budget ? GREEN : ORANGE}>
              {`= ${total}ms` + (walk.w.budget === undefined ? "" : over ? `  > ${walk.w.budget}!` : "  ✓")}
            </Hand>
          )}
          {walk && ws?.done && <GapNote walk={walk.w} over={over} target={at} />}
        </svg>
      </div>
      <div className="ink-sub" style={{ opacity: subO }}>{sub}</div>
      <div className="ink-dock-zone">
        <div className="ink-dock">
          <button onClick={() => { setManual(null); setPlaying((x) => !x); }}>{playing && !manual ? "Pause" : "Play"}</button>
          <button onClick={() => { setManual(null); setScriptNow(0); setPlaying(true); }}>Restart</button>
          <input type="range" min={0} max={TL.duration} value={scriptNow} onChange={(e) => { setManual(null); setScriptNow(Number(e.target.value)); }} />
          <span>space · w · m · c · esc</span>
        </div>
      </div>
    </>
  );
}

/** A reviewer's margin note about the walkthrough that just finished. */
function GapNote({ walk, over, target }: { walk: Walk; over: boolean; target: (id: string) => R }) {
  const spec = over && walk.overGap
    ? { about: "pg", lines: ["miss path is ~55ms, over 50.", "warm the cache on create,", "or accept a slow 1st click?"], at: { x: 1130, y: 300 } }
    : !over && walk.noTargetGap
      ? { about: "create", lines: ["no target for create.", "is 18ms fine?"], at: { x: 20, y: 120 } }
      : null;
  return spec && <Note id={`gap${walk.id}`} lines={spec.lines} at={spec.at} to={target(spec.about)} />;
}

createRoot(document.getElementById("root")!).render(<App />);
