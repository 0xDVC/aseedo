// Prototype only: the system from the data's point of view, driven entirely by the command stream in
// system-model.example.ts. Each spoken turn's commands apply when the sentence ends; the cards, stores,
// lifecycles, and red gap notes are all derived from the model built so far. Nothing here is hand-placed
// except presentation hints (which side of a node its note sits on, where margin notes may go).
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { glyphDataUrl } from "./glyph-images";
import { EDGES, NODE, NODES, WORD, clamp, clip, ease, glyphOf } from "./design-model";
import type { R } from "./design-model";
import { Arrow, BLUE, GRAY, Hand, INK, Note, Paths, RED, beside, gen, k, rp, seedOf } from "./ink-kit";
import { build, carried, lint } from "./system-model";
import type { Cmd, Gap, Model } from "./system-model";
import { DELETE_TURN, TURNS } from "./system-model.example";
import { fromServer } from "./live-model";
import type { ServerGraph } from "./live-model";

// ?live: draw the running server's graph:update instead of the scripted talk.
const LIVE = new URLSearchParams(location.search).has("live");

// ---------- the scripted talk: what is said, which commands it produces, where the speaker looks ----------
type View = { lens: string; ask?: boolean };
const SCRIPT: { said: string; commands?: Cmd[]; view: View }[] = [
  { said: TURNS[0]!.said, commands: TURNS[0]!.commands, view: { lens: "data" } },
  { said: TURNS[1]!.said, commands: TURNS[1]!.commands, view: { lens: "data" } },
  { said: TURNS[3]!.said, commands: TURNS[3]!.commands, view: { lens: "data" } },
  { said: "Who owns a link, though?", view: { lens: "data", ask: true } },
  { said: "Follow a link through the system.", view: { lens: "link" } },
  { said: TURNS[2]!.said, commands: TURNS[2]!.commands, view: { lens: "link" } },
  { said: "What happens when someone deletes one?", view: { lens: "link", ask: true } },
  { said: DELETE_TURN.said, commands: DELETE_TURN.commands, view: { lens: "link", ask: true } },
  { said: "Now follow a click.", view: { lens: "click" } },
  { said: "And if the analytics worker crashes?", view: { lens: "click", ask: true } }
];
const TL = (() => {
  let t = 600;
  const utts: { start: number; words: string[] }[] = [], steps: { t: number; i: number }[] = [];
  SCRIPT.forEach((s, i) => {
    const words = s.said.split(" ");
    utts.push({ start: t, words });
    t += words.length * WORD;
    steps.push({ t: t + 250, i });
    t += s.view.ask || s.commands ? 4200 : 2600;
  });
  return { utts, steps, duration: t };
})();

// ---------- presentation hints and derived text ----------
const nodeName = (id: string) => NODE[id]?.label ?? id;
const SIDE: Record<string, "below" | "belowLeft" | "right"> = { link: "belowLeft", redis: "right", pg: "right" };
const OP_VERB = { create: "writes", read: "reads", update: "updates", delete: "deletes" } as const;
const OP_DOES = { create: "creates it", read: "reads it", update: "updates it", delete: "deletes it" } as const;
const assumed = (s?: string) => (s === "inferred" ? " (assumed)" : "");

function roleText(m: Model, f: Model["fields"][number]) {
  if (f.role === "ref") return `→ ${m.entities.get(f.ref!)?.name ?? f.ref}`;
  const by = f.setBy ? `set by ${nodeName(f.setBy)}` : "set by ?";
  return (f.role === "key" ? `key · ${by}` : by) + assumed(f.status);
}

function placeText(p: Model["places"][number]) {
  const a = p.attrs;
  const parts = p.as === "truth" ? ["source of truth"] : p.as === "copy" ? [`a copy${a.ttl ? ` · ${a.ttl} TTL` : ""}`] : p.as === "transit" ? ["in transit"] : ["derived"];
  if (a.delivery) parts.push(a.delivery.replace(/_/g, " ") + assumed(p.attrStatus.delivery));
  return parts.join(" · ");
}

/** What a node does with an entity, from its placement and its access. */
function touchText(m: Model, entity: string, node: string) {
  const p = m.places.find((q) => q.entity === entity && q.nodeId === node);
  const ops = [...new Set(m.access.filter((a) => a.entity === entity && a.nodeId === node).map((a) => a.op))];
  return [p ? placeText(p) : "", ops.map((o) => OP_DOES[o]).join(", ")].filter(Boolean).join(" · ");
}

function wrap(text: string, n = 32) {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(" ")) {
    if ((line + " " + w).trim().length > n) { out.push(line); line = w; } else line = (line + " " + w).trim();
  }
  if (line) out.push(line);
  return out;
}

// ---------- geometry ----------
function look(id: string) {
  const q = NODE[id]!.at[1]!;
  const s = 52, cx = q.x + q.w / 2, iy = q.y - 6, ly = iy + s + 20;
  const w = Math.max(s, NODE[id]!.label.length * 9.5) + 20;
  return { s, cx, iy, ly, r: { x: cx - w / 2, y: iy - 8, w, h: ly + 10 - (iy - 8) } };
}
const LEVEL1 = NODES.filter((n) => n.at[1] && n.id !== "shortener");

/** Entity cards left to right in relation order; a card keeps its place as later ones arrive. */
function layoutCards(m: Model) {
  const ids = [...m.entities.keys()];
  const rank = (id: string): number => {
    const r = m.rels.find((x) => x.to === id);
    return r ? rank(r.from) + 1 : 0;
  };
  ids.sort((a, b) => rank(a) - rank(b));
  const out = new Map<string, R>();
  let x = 20;
  for (const id of ids) {
    const fs = m.fields.filter((f) => f.entity === id);
    const w = Math.max(240, ...fs.map((f) => f.field.length * 9.5 + roleText(m, f).length * 7.4 + 70));
    out.set(id, { x, y: 150, w, h: 62 + fs.length * 36 + 8 });
    x += w + 140;
  }
  return out;
}

// ---------- app ----------
function App() {
  const [now, setNow] = useState(0);
  const [wall, setWall] = useState(() => performance.now());
  const [playing, setPlaying] = useState(true);
  const [manual, setManual] = useState<View | null>(null);
  const [icons, setIcons] = useState<Record<string, string>>({});
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const [server, setServer] = useState<ReturnType<typeof fromServer> | null>(null);
  const [heard, setHeard] = useState<{ text: string; at: number }>({ text: "", at: -1e9 });

  useEffect(() => {
    if (!LIVE) return;
    let ws: WebSocket, closed = false;
    const connect = () => {
      ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
      ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.type === "graph:update" && msg.graph) setServer(fromServer(msg.graph as ServerGraph));
        if ((msg.type === "transcript:partial" || msg.type === "transcript:committed") && msg.text) setHeard({ text: msg.text, at: performance.now() });
      };
      ws.onclose = () => { if (!closed) setTimeout(connect, 1000); };
    };
    connect();
    return () => { closed = true; ws.close(); };
  }, []);

  useEffect(() => {
    void Promise.all(LEVEL1.concat(NODE.shortener!).map(async (n) => [n.id, await glyphDataUrl(glyphOf(n), false)] as const)).then((p) =>
      setIcons(Object.fromEntries(p.filter((x): x is readonly [string, string] => !!x[1]))));
    let raf = 0, last = performance.now();
    const tick = (t: number) => {
      if (playingRef.current) setNow((n) => Math.min(TL.duration, n + (t - last)));
      setWall(t);
      last = t;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // The model is whatever has been said so far.
  const done = LIVE ? [] : TL.steps.filter((s) => s.t <= now).map((s) => SCRIPT[s.i]!);
  const m = LIVE ? server?.m ?? build([]) : build(done.flatMap((s) => s.commands ?? []));
  // Live gaps come from the server's rules; scripted ones from the same rules in TypeScript.
  const gaps = LIVE ? server?.gaps ?? [] : lint(m, nodeName);
  let view: View = manual ?? done[done.length - 1]?.view ?? { lens: "data", ask: LIVE };
  if (view.lens !== "data" && !m.entities.has(view.lens)) view = { lens: "data" };

  // First time each piece shows up, so new things fade in as they are said.
  const seen = useRef(new Map<string, number>()).current;
  const appear = (key: string, delay = 0) => {
    if (!seen.has(key)) seen.set(key, wall);
    return ease(clamp((wall - seen.get(key)! - delay) / 380));
  };

  const L = useRef({ cur: view.lens, prev: view.lens, at: -1e9 }).current;
  if (view.lens !== L.cur) { L.prev = L.cur; L.cur = view.lens; L.at = wall; }
  const p = clamp((wall - L.at) / 500);

  const take = (v: View) => { setPlaying(false); setManual(v); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === " ") { e.preventDefault(); setManual(null); setPlaying((x) => !x); }
      else if (e.key === "1") take({ lens: "data" });
      else if (e.key === "2") take({ lens: "link" });
      else if (e.key === "3") take({ lens: "click" });
      else if (e.key === "?") take({ lens: view.lens, ask: !view.ask });
      else if (e.key === "Escape") take({ lens: "data" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  let sub = "", subO = 0;
  if (LIVE) { sub = heard.text; subO = clamp(1 - (wall - heard.at - 2000) / 600); }
  else if (!manual) {
    let i = -1;
    TL.utts.forEach((u, j) => { if (u.start <= now) i = j; });
    if (i >= 0) {
      const u = TL.utts[i]!;
      sub = u.words.slice(0, Math.min(u.words.length, Math.floor((now - u.start) / WORD) + 1)).join(" ");
      subO = clamp(1 - (now - (u.start + u.words.length * WORD) - 2000) / 600);
    }
  }

  const draw = (lens: string, o: number, live: boolean) => {
    const ask = live && !!view.ask;
    return lens === "data"
      ? <DataLens key="data" m={m} gaps={ask ? gaps : []} o={o} appear={live ? appear : () => 1} onFollow={(id) => take({ lens: id })} />
      : <FollowLens key={lens} m={m} entity={lens} gaps={ask ? gaps : []} o={o} appear={live ? (key, d) => appear(`${lens}/${key}`, d) : () => 1} icons={icons} />;
  };

  return (
    <>
      <div className="ink-stage">
        <svg viewBox="-20 -110 1450 880" preserveAspectRatio="xMidYMid meet">
          <g>
            <Hand x={0} y={-70} size={17} color={L.cur === "data" ? INK : GRAY} className="ink-crumb" onClick={() => take({ lens: "data" })}>the data</Hand>
            {L.cur !== "data" && <Hand x={92} y={-70} size={17}>{`›  following a ${m.entities.get(L.cur)?.name.toLowerCase() ?? L.cur}`}</Hand>}
          </g>
          {L.prev !== L.cur && p < 1 && draw(L.prev, 1 - clamp(p / 0.4), false)}
          {draw(L.cur, clamp((p - 0.3) / 0.7), true)}
        </svg>
      </div>
      <div className="ink-sub" style={{ opacity: subO }}>{sub}</div>
      <div className="ink-dock-zone">
        <div className="ink-dock">
          {LIVE ? <span>{server ? "live" : "connecting…"}</span> : <>
            <button onClick={() => { setManual(null); setPlaying((x) => !x); }}>{playing && !manual ? "Pause" : "Play"}</button>
            <button onClick={() => { setManual(null); setNow(0); setPlaying(true); }}>Restart</button>
            <input type="range" min={0} max={TL.duration} value={now} onChange={(e) => { setManual(null); setNow(Number(e.target.value)); }} />
          </>}
          <span>space · 1 data · 2 link · 3 click · ? ask</span>
        </div>
      </div>
    </>
  );
}

type Appear = (key: string, delay?: number) => number;

// ---------- lens: the data ----------
function DataLens({ m, gaps, o, appear, onFollow }: { m: Model; gaps: Gap[]; o: number; appear: Appear; onFollow: (id: string) => void }) {
  const [icons, setIcons] = useState<Record<string, string>>({});
  const stores = [...new Set(m.places.map((p) => p.nodeId))].join(",");
  useEffect(() => {
    void Promise.all(stores.split(",").filter(Boolean).map(async (id) => [id, await glyphDataUrl(glyphOf(NODE[id]!), false)] as const)).then((p) =>
      setIcons(Object.fromEntries(p.filter((x): x is readonly [string, string] => !!x[1]))));
  }, [stores]);
  const cards = layoutCards(m);
  // Gaps about data, not about the running system: a missing entity or field.
  const mine = gaps.filter((g) => m.entities.has(g.about) || g.about.includes("."));
  return (
    <g opacity={o}>
      {[...cards].map(([id, q]) => {
        const e = m.entities.get(id)!, open = e.status === "open";
        const a = appear(`e:${id}`);
        const color = open ? GRAY : INK;
        const box = rp(`card${id}${k(q.x, q.y, q.w, q.h)}`, () => gen.rectangle(q.x, q.y, q.w, q.h, { seed: seedOf(id), stroke: color, strokeWidth: 1.4, roughness: 1.2, strokeLineDash: open ? [8, 8] : undefined }));
        const rule = rp(`cardl${id}${k(q.x, q.y, q.w)}`, () => gen.line(q.x + 8, q.y + 50, q.x + q.w - 8, q.y + 50, { seed: seedOf(id) + 1, stroke: color, strokeWidth: 1, roughness: 1 }));
        const fields = m.fields.filter((f) => f.entity === id);
        const lives = m.places.filter((p) => p.entity === id);
        const followable = lives.length > 0;
        const asked = mine.some((g) => g.about === id);
        return (
          <g key={id} opacity={a} transform={`translate(0 ${(1 - a) * 8})`} className={followable ? "ink-zoom" : undefined} onClick={followable ? () => onFollow(id) : undefined}>
            <rect x={q.x} y={q.y} width={q.w} height={q.h} fill="transparent" />
            <Paths ps={[...box, ...rule]} />
            <Hand x={q.x + 16} y={q.y + 34} size={24} color={color}>{e.name + (open ? " ?" : "")}</Hand>
            {fields.map((f, i) => {
              const fa = appear(`f:${id}.${f.field}`, 120 + i * 90);
              const pointsOpen = f.role === "ref" && m.entities.get(f.ref!)?.status === "open";
              return (
                <g key={f.field} opacity={fa}>
                  <Hand x={q.x + 16} y={q.y + 84 + i * 36} size={17} color={color}>{f.field}</Hand>
                  <Hand x={q.x + q.w - 14} y={q.y + 84 + i * 36} size={14} color={pointsOpen && mine.length ? RED : GRAY} anchor="end"
                    opacity={f.status === "inferred" ? 0.65 : 1}>{roleText(m, f)}</Hand>
                </g>
              );
            })}
            {lives.length > 0 && <Hand x={q.x + 4} y={q.y + q.h + 34} size={14} color={GRAY}>lives in</Hand>}
            {lives.map((l, i) => {
              const x = q.x + 70 + i * 175, y = q.y + q.h + 10;
              return (
                <g key={l.nodeId} opacity={appear(`p:${id}@${l.nodeId}`, 200)}>
                  {icons[l.nodeId] && <image href={icons[l.nodeId]} x={x} y={y} width={34} height={34} />}
                  <Hand x={x + 42} y={y + 16} size={15}>{nodeName(l.nodeId)}</Hand>
                  <Hand x={x + 42} y={y + 34} size={13} color={GRAY}>{l.as === "truth" ? "the row" : l.as === "copy" ? `a copy${l.attrs.ttl ? `, ${l.attrs.ttl}` : ""}` : l.as === "transit" ? "in transit" : "derived"}</Hand>
                </g>
              );
            })}
            {lives.length === 0 && <Hand x={q.x + 4} y={q.y + q.h + 30} size={14} color={asked ? RED : GRAY}>lives nowhere yet</Hand>}
          </g>
        );
      })}
      {m.rels.map((r) => {
        const A = cards.get(r.from), B = cards.get(r.to);
        if (!A || !B) return null;
        const a = appear(`r:${r.from}>${r.to}`, 300);
        const y = A.y + 30, x1 = A.x + A.w + 8, x2 = B.x - 8;
        const lbl = beside(x1, y, x2, y, 1);
        const [ca, cb] = r.cardinality.split(":") as [string, string];
        const word = (c: string) => (c === "N" || c === "M" ? "many" : c);
        const faint = m.entities.get(r.from)?.status === "open";
        return (
          <g key={`${r.from}>${r.to}`} opacity={a}>
            <Arrow id={`rel${r.from}${r.to}`} x1={x1} y1={y} x2={x2} y2={y} color={faint ? GRAY : INK} dashed={faint} />
            <Hand x={lbl.x} y={lbl.y} size={15} color={GRAY} anchor="middle">{r.label}</Hand>
            <Hand x={x1 + 6} y={y + 22} size={15} color={BLUE}>{word(ca)}</Hand>
            <Hand x={x2 - 10} y={y + 22} size={15} color={BLUE} anchor="end">{word(cb)}</Hand>
          </g>
        );
      })}
      {mine.map((g, i) => {
        const target = cards.get(g.about) ?? cards.get(g.about.split(".")[0]!);
        if (!target) return null;
        return (
          <g key={g.rule + g.about} opacity={appear(`gap:${g.rule}:${g.about}`, 250 + i * 200)}>
            <Note id={`gap${g.rule}${g.about}`} to={m.places.some((p) => p.entity === g.about) ? target : { ...target, x: target.x + target.w * 0.6, w: target.w * 0.4 }} at={{ x: target.x + 10, y: target.y + target.h + 110 + i * 90 }} lines={wrap(g.message, 36)} />
          </g>
        );
      })}
    </g>
  );
}

// ---------- lens: follow one entity through the running system ----------
// Places a margin note may go on the level-1 board, nearest free one first.
const SLOTS = [{ x: 1120, y: 190 }, { x: 1120, y: 390 }, { x: 20, y: 380 }];

function FollowLens({ m, entity, gaps, o, appear, icons }: { m: Model; entity: string; gaps: Gap[]; o: number; appear: Appear; icons: Record<string, string> }) {
  const frame = NODE.shortener!.at[1]!;
  const frameP = rp(`mframe${k(frame.x, frame.y)}`, () => gen.rectangle(frame.x, frame.y, frame.w, frame.h, { seed: 41, stroke: GRAY, strokeWidth: 1.1, roughness: 1.3, strokeLineDash: [9, 9] }));
  const touched = LEVEL1.map((n) => n.id).filter((id) => touchText(m, entity, id));
  // An architecture edge carries the entity when a component touches it in the node at the other end.
  const carry = new Map<string, Set<string>>();
  for (const c of carried(m, entity)) {
    const e = EDGES[1].find((x) => (x.from === c.from && x.to === c.to) || (x.from === c.to && x.to === c.from));
    if (e) carry.set(e.id, (carry.get(e.id) ?? new Set()).add(OP_VERB[c.op]));
  }
  const lifeLayout = lifeGeometry(m, entity);
  // Gaps about this entity in the running system or its lifecycle; each note takes the nearest free slot.
  const free = [...SLOTS];
  const notes = gaps.filter((g) => g.entity === entity && !m.entities.has(g.about) && !g.about.includes(".")).map((g) => {
    const to = g.about.includes(":") ? lifeLayout.rect(g.about.split(":")[1]!) : NODE[g.about]?.at[1] ? look(g.about).r : null;
    if (!to || !free.length) return null;
    const c = { x: to.x + to.w / 2, y: to.y + to.h / 2 };
    free.sort((a, b) => Math.hypot(a.x + 130 - c.x, a.y + 30 - c.y) - Math.hypot(b.x + 130 - c.x, b.y + 30 - c.y));
    return { g, to, at: free.shift()! };
  }).filter((x) => !!x);
  return (
    <g opacity={o}>
      <g opacity={0.55}>
        <Paths ps={frameP} />
        {icons.shortener && <image href={icons.shortener} x={frame.x + 14} y={frame.y + 12} width={28} height={28} />}
        <Hand x={frame.x + 50} y={frame.y + 33} size={19} color={GRAY}>URL Shortener</Hand>
      </g>
      {EDGES[1].map((e) => {
        const ops = carry.get(e.id);
        const [x1, y1, x2, y2] = clip(look(e.from).r, look(e.to).r, 10);
        const lbl = beside(x1, y1, x2, y2, 1);
        return (
          <g key={e.id} opacity={ops ? 1 : 0.18}>
            <Arrow id={e.id} x1={x1} y1={y1} x2={x2} y2={y2} color={ops ? BLUE : INK} dashed={e.async} width={ops ? 1.8 : 1.2} />
            {ops && <Hand x={lbl.x} y={lbl.y} size={14} color={BLUE} anchor={lbl.anchor}>{[...ops].join(" · ")}</Hand>}
          </g>
        );
      })}
      {LEVEL1.map((n) => {
        const t = touchText(m, entity, n.id), v = look(n.id);
        const side = SIDE[n.id] ?? "below";
        const tx = side === "belowLeft" ? v.cx - 14 : side === "right" ? v.r.x + v.r.w + 4 : v.cx;
        const ty = side === "right" ? v.iy + 34 : v.ly + 22;
        return (
          <g key={n.id} opacity={t ? 1 : 0.22}>
            {icons[n.id] && <image href={icons[n.id]} x={v.cx - v.s / 2} y={v.iy} width={v.s} height={v.s} />}
            <Hand x={v.cx} y={v.ly} size={17} anchor="middle">{n.label}</Hand>
            {t && <Hand x={tx} y={ty} size={14} color={BLUE} anchor={side === "belowLeft" ? "end" : side === "right" ? "start" : "middle"}
              opacity={appear(`t:${n.id}:${t}`, 200 + touched.indexOf(n.id) * 160)}>{t}</Hand>}
          </g>
        );
      })}
      <Life m={m} entity={entity} geo={lifeLayout} gaps={gaps} appear={appear} />
      {notes.map((n, i) => (
        <g key={n!.g.rule + n!.g.about} opacity={appear(`gap:${n!.g.rule}:${n!.g.about}`, 250 + i * 250)}>
          <Note id={`gap${n!.g.rule}${n!.g.about}`} to={n!.to} at={n!.at} lines={wrap(n!.g.message, n!.at.x > 1000 ? 28 : 34)} />
        </g>
      ))}
    </g>
  );
}

// ---------- lifecycle strip ----------
const LIFE_Y = -42, LIFE_X = 470, LIFE_GAP = 96;
function lifeGeometry(m: Model, entity: string) {
  const states = m.states.filter((s) => s.entity === entity);
  let x = LIFE_X;
  const pos = new Map<string, { x: number; w: number; i: number }>();
  states.forEach((s, i) => { const w = s.state.length * 10 + 34; pos.set(s.state, { x, w, i }); x += w + LIFE_GAP; });
  return { states, pos, rect: (state: string) => { const p = pos.get(state); return p ? { x: p.x, y: LIFE_Y - 20, w: p.w, h: 40 } : null; } };
}

function Life({ m, entity, geo, gaps, appear }: { m: Model; entity: string; geo: ReturnType<typeof lifeGeometry>; gaps: Gap[]; appear: Appear }) {
  const y = LIFE_Y;
  if (!geo.states.length) return null;
  const transitions = m.transitions.filter((t) => t.entity === entity);
  const flagged = new Set(gaps.filter((g) => g.rule === "unreachable_state").map((g) => g.about));
  const name = m.entities.get(entity)!.name.toLowerCase();
  return (
    <g>
      <Hand x={LIFE_X - 18} y={y + 6} size={15} color={GRAY} anchor="end" opacity={appear("life")}>{`a ${name}'s life`}</Hand>
      {geo.states.map((s) => {
        const r = geo.pos.get(s.state)!;
        const reached = s.initial || transitions.some((t) => t.to === s.state);
        const red = flagged.has(`${entity}:${s.state}`);
        const color = red ? RED : reached ? INK : GRAY;
        const e = rp(`st${entity}${s.state}${k(r.x, r.w)}${color}${reached}`, () => gen.ellipse(r.x + r.w / 2, y, r.w, 40, { seed: seedOf(s.state), stroke: color, strokeWidth: 1.3, roughness: 1.1, strokeLineDash: reached ? undefined : [6, 6] }));
        return (
          <g key={s.state} opacity={appear(`s:${s.state}`, 100 + r.i * 120)}>
            <Paths ps={e} />
            <Hand x={r.x + r.w / 2} y={y + 6} size={16} color={color} anchor="middle">{s.state + (reached ? "" : " ?")}</Hand>
          </g>
        );
      })}
      {transitions.map((t) => {
        const A = geo.pos.get(t.from), B = geo.pos.get(t.to);
        if (!A || !B) return null;
        const a = appear(`t:${t.from}>${t.to}`, 400);
        if (B.i === A.i + 1) {
          // Neighbours: a straight arrow with the trigger written above it.
          return (
            <g key={t.from + t.to} opacity={a}>
              <Arrow id={`ls${entity}${t.from}${t.to}`} x1={A.x + A.w + 6} y1={y} x2={B.x - 6} y2={y} color={INK} width={1.2} />
              <Hand x={(A.x + A.w + B.x) / 2} y={y - 12} size={13} color={GRAY} anchor="middle">{t.on}</Hand>
            </g>
          );
        }
        // Anything else bows underneath, deeper the further it jumps, so curves don't stack.
        const sx = A.x + A.w / 2, ex = B.x + B.w / 2, by = y + 22, depth = 18 + Math.abs(B.i - A.i) * 14;
        const mx = (sx + ex) / 2, my = by + depth;
        const c = rp(`lc${entity}${t.from}${t.to}${k(sx, ex)}`, () => gen.curve([[sx, by], [mx, my], [ex, by + 2]], { seed: seedOf(t.from + t.to), stroke: INK, strokeWidth: 1.3, roughness: 0.8 }));
        const ang = Math.atan2(by + 2 - my, ex - mx);
        const h = rp(`lch${entity}${t.from}${t.to}${k(ex)}`, () => gen.linearPath([[ex - 11 * Math.cos(ang - 0.5), by + 2 - 11 * Math.sin(ang - 0.5)], [ex, by + 2], [ex - 11 * Math.cos(ang + 0.5), by + 2 - 11 * Math.sin(ang + 0.5)]], { seed: seedOf(t.to), stroke: INK, strokeWidth: 1.3, roughness: 0.5 }));
        return (
          <g key={t.from + t.to} opacity={a}>
            <Paths ps={[...c, ...h]} />
            <Hand x={mx} y={my + 14} size={13} color={GRAY} anchor="middle">{t.on}</Hand>
          </g>
        );
      })}
    </g>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
