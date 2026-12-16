// Prototype only: what a learner keeps across sessions. Each session's turns are replayed through the
// same gap rules the server runs; a gap that appears is a concept met, a gap the speaker's own words
// clear is a concept resolved, and a gap still there at the end was left open.
import { CONCEPT, CONCEPTS } from "./concepts";
import { build, lint } from "./system-model";
import type { Cmd, Gap } from "./system-model";

export interface Session { id: string; date: string; title: string; nodes: Record<string, string>; turns: { said: string; commands: Cmd[] }[] }
export type Mark = "resolved" | "open" | "none";
export interface Moment { session: Session; kind: "hit" | "resolved" | "open"; gap: Gap; said?: string; byYou?: boolean }

export function replay(s: Session): Moment[] {
  const out: Moment[] = [];
  const cmds: Cmd[] = [];
  let prev = new Map<string, Gap>();
  for (const t of s.turns) {
    cmds.push(...t.commands);
    const gaps = lint(build(cmds), (id) => s.nodes[id] ?? id).filter((g) => CONCEPT[g.rule]);
    const cur = new Map(gaps.map((g) => [`${g.rule}|${g.about}`, g]));
    for (const [key, g] of cur) if (!prev.has(key)) out.push({ session: s, kind: "hit", gap: g });
    for (const [key, g] of prev) if (!cur.has(key)) {
      // Cleared by the speaker's own facts, not by something the model assumed.
      const byYou = t.commands.every((c) => (c.status ?? "said") === "said");
      out.push({ session: s, kind: "resolved", gap: g, said: t.said, byYou });
    }
    prev = cur;
  }
  for (const g of prev.values()) out.push({ session: s, kind: "open", gap: g });
  return out;
}

export function memory(sessions: Session[]) {
  const moments = sessions.flatMap(replay);
  const mark = (rule: string, s: Session): Mark => {
    const mine = moments.filter((m) => m.session === s && m.gap.rule === rule);
    if (mine.some((m) => m.kind === "open")) return "open";
    if (mine.some((m) => m.kind === "resolved" && m.byYou)) return "resolved";
    return "none";
  };
  const rows = CONCEPTS.map((c) => {
    const marks = sessions.map((s) => mark(c.rule, s));
    return { concept: c, marks, moments: moments.filter((m) => m.gap.rule === c.rule && m.kind !== "hit") };
  }).filter((r) => r.marks.some((m) => m !== "none"));
  return { rows, pattern: pattern(sessions, rows) };
}

const listed = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** The one thing worth saying out loud: a concept you once handled and keep leaving open, or one that is open again and again. */
function pattern(sessions: Session[], rows: { concept: { rule: string; name: string }; marks: Mark[] }[]) {
  let best: { rule: string; score: number; lines: string[] } | null = null;
  for (const r of rows) {
    const open = r.marks.flatMap((m, i) => (m === "open" ? [i] : []));
    const fixed = r.marks.flatMap((m, i) => (m === "resolved" ? [i] : []));
    if (open.length < 2) continue;
    const slipped = fixed.length > 0 && fixed[0]! < open[open.length - 1]!;
    const score = open.length * 2 + (slipped ? 3 : 0) + (open.includes(sessions.length - 1) ? 1 : 0);
    const later = open.filter((i) => !slipped || i > fixed[0]!).map((i) => sessions[i]!.title);
    const lines = slipped
      ? [`you closed ${r.concept.name} yourself in ${sessions[fixed[0]!]!.title},`, `then left it open in ${listed(later)}.`]
      : [`${r.concept.name} was left open`, `in ${open.length} of ${sessions.length} designs.`];
    if (!best || score > best.score) best = { rule: r.concept.rule, score, lines };
  }
  return best;
}
