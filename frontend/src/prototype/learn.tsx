// Prototype only: the learner's memory. Concepts met across past sessions, as a hand-drawn ledger:
// a tick where the learner closed the gap in their own words, a circle where it was left open.
// Every mark comes from replaying the sessions through the gap rules; only the sessions are scripted.
import { createRoot } from "react-dom/client";
import { BLUE, GRAY, GREEN, Hand, INK, Note, Paths, RED, gen, k, rp, seedOf } from "./ink-kit";
import { memory } from "./learner-memory";
import type { Mark, Moment } from "./learner-memory";
import { SESSIONS } from "./learner-sessions";
import { CONCEPT } from "./concepts";

const { rows: found, pattern } = memory(SESSIONS);
// The pattern's concept goes last, so its margin note sits right under it.
const rows = [...found.filter((r) => r.concept.rule !== pattern?.rule), ...found.filter((r) => r.concept.rule === pattern?.rule)];

const COL = (i: number) => 420 + i * 150, TOP = 250, ROW = 120, QX = 1000;

function wrap(text: string, max: number) {
  const lines: string[] = [];
  for (const w of text.split(" ")) {
    const last = lines[lines.length - 1];
    if (last !== undefined && (last + " " + w).length <= max) lines[lines.length - 1] = last + " " + w;
    else lines.push(w);
  }
  return lines;
}

function MarkAt({ mark, x, y, id, title }: { mark: Mark; x: number; y: number; id: string; title: string }) {
  const seed = seedOf(id);
  if (mark === "resolved")
    return <g><title>{title}</title><Paths ps={rp(`t${id}${k(x, y)}`, () => gen.linearPath([[x - 13, y + 1], [x - 3, y + 12], [x + 16, y - 14]], { seed, stroke: GREEN, strokeWidth: 2.4, roughness: 1.1 }))} /></g>;
  if (mark === "open")
    return (
      <g>
        <title>{title}</title>
        <Paths ps={rp(`o${id}${k(x, y)}`, () => gen.ellipse(x, y, 44, 40, { seed, stroke: RED, strokeWidth: 1.8, roughness: 1.3 }))} />
        <Hand x={x} y={y + 7} size={20} color={RED} anchor="middle" halo={false}>?</Hand>
      </g>
    );
  return <Paths opacity={0.45} ps={rp(`n${id}${k(x, y)}`, () => gen.line(x - 8, y, x + 8, y, { seed, stroke: GRAY, strokeWidth: 1.2 }))} />;
}

function Ledger() {
  const span = `${SESSIONS.length} designs, ${SESSIONS[0]!.date} to ${SESSIONS[SESSIONS.length - 1]!.date}.`;
  const prow = rows.findIndex((r) => r.concept.rule === pattern?.rule);
  const pmarks = prow >= 0 ? rows[prow]!.marks.flatMap((m, i) => (m === "open" ? [COL(i)] : [])) : [];
  const bottom = TOP + rows.length * ROW;
  const line = (id: string, x1: number, y1: number, x2: number, y2: number, o = 0.5) =>
    <Paths opacity={o} ps={rp(`${id}${k(x1, y1, x2, y2)}`, () => gen.line(x1, y1, x2, y2, { seed: seedOf(id), stroke: GRAY, strokeWidth: 1, roughness: 0.8 }))} />;

  return (
    <div className="ink-stage">
      <svg viewBox="0 0 1440 860" preserveAspectRatio="xMidYMid meet">
        <Hand x={80} y={92} size={34}>what you kept</Hand>
        <Hand x={80} y={126} size={16} color={GRAY}>{span} a tick is a gap you closed in your own words; a circle is one you left open.</Hand>

        {SESSIONS.map((s, i) => (
          <g key={s.id}>
            <Hand x={COL(i)} y={200} size={17} anchor="middle">{s.title}</Hand>
            <Hand x={COL(i)} y={222} size={13} color={GRAY} anchor="middle">{s.date}</Hand>
          </g>
        ))}
        <Hand x={QX} y={210} size={15} color={GRAY}>in your own words</Hand>
        {line("head", 80, 244, 1380, 244, 0.7)}

        {rows.map((r, ri) => {
          const y0 = TOP + ri * ROW, cy = y0 + 60;
          const met = r.marks.filter((m) => m !== "none").length, closed = r.marks.filter((m) => m === "resolved").length;
          const mine = r.moments.find((m) => m.kind === "resolved" && m.byYou) as Moment | undefined;
          const quote = mine ? wrap(`“${mine.said}”`, 40) : [];
          return (
            <g key={r.concept.rule}>
              <Hand x={80} y={cy - 4} size={21} color={ri === prow ? RED : INK}>{r.concept.name}</Hand>
              <Hand x={80} y={cy + 20} size={13} color={GRAY}>met in {met} {met === 1 ? "design" : "designs"}, closed {closed}</Hand>
              {r.marks.map((m, i) => {
                const at = r.moments.find((x) => x.session === SESSIONS[i] && x.kind === (m === "open" ? "open" : "resolved"));
                const title = m === "open" ? at?.gap.message ?? "" : m === "resolved" ? `you said: ${at?.said ?? ""}` : "";
                return <MarkAt key={i} mark={m} x={COL(i)} y={cy} id={`${r.concept.rule}${i}`} title={title} />;
              })}
              {quote.map((l, i) => <Hand key={i} x={QX} y={y0 + 34 + i * 20} size={15}>{l}</Hand>)}
              {mine && <Hand x={QX} y={y0 + 40 + quote.length * 20} size={13} color={GRAY}>{mine.session.title}, {mine.session.date}</Hand>}
              {ri < rows.length - 1 && line(`row${ri}`, 80, y0 + ROW, 1380, y0 + ROW, 0.3)}
            </g>
          );
        })}

        {pattern && pmarks.length > 0 && (
          <>
            <Note id="pattern" lines={pattern.lines} at={{ x: COL(0) - 20, y: bottom + 70 }}
              to={{ x: Math.min(...pmarks) - 26, y: TOP + prow * ROW + 36, w: Math.max(...pmarks) - Math.min(...pmarks) + 52, h: 48 }} />
            <Hand x={COL(0) - 20} y={bottom + 150} size={15} color={GRAY}>next time a design keeps a copy, the board asks before it draws:</Hand>
            <Hand x={COL(0) - 20} y={bottom + 178} size={19} color={BLUE}>{CONCEPT[pattern.rule]!.question}</Hand>
          </>
        )}
      </svg>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Ledger />);
