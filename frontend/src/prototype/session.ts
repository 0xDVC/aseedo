// Prototype only: a scripted design session and the session model it builds.
// Timing simulates the proposed pipeline: the fast lane fires an op ~250 ms after the
// word that completes its phrase; the slow lane settles the utterance ~900 ms after it ends.

export type NodeKind = "client" | "gateway" | "service" | "database" | "cache" | "queue" | "worker";
export type Status = "proposed" | "decided" | "revoked";

export type Op =
  | { k: "context"; name: string }
  | { k: "req"; id: string; text: string; quality?: boolean }
  | { k: "metric"; id: string; metric: string }
  | { k: "node"; id: string; label: string; kind: NodeKind; col: number; row: number }
  | { k: "edge"; id: string; from: string; to: string; label: string }
  | { k: "revoke"; ids: string[] }
  | { k: "decision"; id: string; text: string; about: string }
  | { k: "gap"; id: string; text: string; about: string; rule: string }
  | { k: "resolve"; id: string }
  | { k: "later"; id: string; text: string; about: string };

interface ScriptOp {
  at: string; // phrase whose last word fires the op; "" fires after the silence
  span?: string; // words quoted as the source, defaults to `at`
  op: Op;
}
interface Utterance {
  text: string;
  silence?: number;
  ops: ScriptOp[];
}

const node = (id: string, label: string, kind: NodeKind, col: number, row: number): Op => ({ k: "node", id, label, kind, col, row });
const edge = (id: string, from: string, to: string, label: string): Op => ({ k: "edge", id, from, to, label });

export const SCRIPT: Utterance[] = [
  { text: "Okay, today we're designing a URL shortener.", ops: [{ at: "a URL shortener.", op: { k: "context", name: "URL shortener" } }] },
  {
    text: "Users paste a long URL and get a short link back, and anyone who clicks the link gets redirected.",
    ops: [
      { at: "get a short link back,", op: { k: "req", id: "fr1", text: "Create a short link" } },
      { at: "the link gets redirected.", op: { k: "req", id: "fr2", text: "Redirect on click" } }
    ]
  },
  {
    text: "It's very read heavy, like a hundred reads per write, and redirects have to feel instant.",
    ops: [
      { at: "a hundred reads per write,", op: { k: "req", id: "nfr1", text: "Read heavy, about 100:1", quality: true } },
      { at: "have to feel instant.", op: { k: "req", id: "nfr2", text: "Redirects feel instant", quality: true } }
    ]
  },
  {
    text: "So the browser calls a link service,",
    ops: [
      { at: "the browser", op: node("browser", "Browser", "client", 0, 0) },
      { at: "a link service,", op: node("api", "Link Service", "service", 2, 0) },
      { at: "a link service,", span: "the browser calls a link service,", op: edge("e1", "browser", "api", "calls") }
    ]
  },
  {
    text: "which stores links in Mongo. No wait, actually Postgres, I want transactions for custom aliases.",
    ops: [
      { at: "links in Mongo.", op: node("mongo", "Mongo", "database", 3, 0) },
      { at: "links in Mongo.", op: edge("e2", "api", "mongo", "stores links") },
      { at: "No wait, actually", op: { k: "revoke", ids: ["mongo", "e2"] } },
      { at: "actually Postgres,", op: node("pg", "Postgres", "database", 3, 0) },
      { at: "actually Postgres,", span: "stores links in Mongo. No wait, actually Postgres,", op: edge("e3", "api", "pg", "stores links") },
      { at: "I want transactions for custom aliases.", op: { k: "decision", id: "d1", text: "Postgres over Mongo", about: "pg" } }
    ]
  },
  {
    text: "Redirects read through a Redis cache first.",
    ops: [
      { at: "a Redis cache", op: node("redis", "Redis", "cache", 3, -1) },
      { at: "cache first.", span: "Redirects read through a Redis cache first.", op: edge("e4", "api", "redis", "reads first") }
    ]
  },
  {
    text: "Every click goes onto Kafka, and an analytics worker writes them to ClickHouse.",
    ops: [
      { at: "onto Kafka,", op: node("kafka", "Kafka", "queue", 2, 1) },
      { at: "onto Kafka,", span: "Every click goes onto Kafka,", op: edge("e5", "api", "kafka", "publishes clicks") },
      { at: "an analytics worker", op: node("worker", "Analytics Worker", "worker", 3, 1) },
      { at: "an analytics worker", op: edge("e6", "kafka", "worker", "consumes") },
      { at: "to ClickHouse.", op: node("ch", "ClickHouse", "database", 4, 1) },
      { at: "to ClickHouse.", span: "writes them to ClickHouse.", op: edge("e7", "worker", "ch", "writes") }
    ]
  },
  {
    text: "",
    silence: 1600,
    ops: [{ at: "", op: { k: "gap", id: "g1", about: "api", rule: "Public entrypoint without gateway", text: "Is anything in front of the Link Service for TLS and rate limits?" } }]
  },
  {
    text: "",
    silence: 1400,
    ops: [{ at: "", op: { k: "gap", id: "g2", about: "nfr2", rule: "Requirement without metric", text: "Redirects should feel instant: under how many ms at p99?" } }]
  },
  {
    text: "",
    silence: 1400,
    ops: [{ at: "", op: { k: "gap", id: "g3", about: "redis", rule: "Cache without invalidation", text: "When a link is deleted, how does Redis find out?" } }]
  },
  {
    text: "Good point. Put an API gateway in front, and we'll add rate limiting later.",
    ops: [
      { at: "an API gateway", op: node("gw", "API Gateway", "gateway", 1, 0) },
      { at: "in front,", op: { k: "revoke", ids: ["e1"] } },
      { at: "in front,", span: "Put an API gateway in front,", op: edge("e8", "browser", "gw", "calls") },
      { at: "in front,", span: "Put an API gateway in front,", op: edge("e9", "gw", "api", "routes") },
      { at: "in front,", op: { k: "resolve", id: "g1" } },
      { at: "rate limiting later.", op: { k: "later", id: "l1", text: "rate limiting", about: "gw" } }
    ]
  },
  {
    text: "And redirects under fifty milliseconds at p99.",
    ops: [
      { at: "at p99.", op: { k: "metric", id: "nfr2", metric: "p99 under 50 ms" } },
      { at: "at p99.", op: { k: "resolve", id: "g2" } }
    ]
  }
];

const WORD_MS = 330;
const FAST_LANE_MS = 250;
const SLOW_LANE_MS = 900;
const GAP_BETWEEN_UTTERANCES = 500;

export type Event =
  | { t: number; kind: "word"; utt: number; i: number }
  | { t: number; kind: "op"; utt: number; op: Op; span: [number, number] }
  | { t: number; kind: "settle"; utt: number };

export const WORDS: string[][] = SCRIPT.map((u) => (u.text ? u.text.split(" ") : []));

function phraseRange(words: string[], phrase: string, from = 0): [number, number] {
  const p = phrase.split(" ");
  for (let i = 0; i + p.length <= words.length; i++) {
    if (p.every((w, j) => words[i + j] === w)) return [i, i + p.length - 1];
  }
  void from;
  throw new Error(`phrase not found: ${phrase}`);
}

function compile(): { events: Event[]; duration: number } {
  const events: Event[] = [];
  let t = 400;
  SCRIPT.forEach((u, utt) => {
    const words = WORDS[utt]!;
    if (words.length === 0) {
      t += u.silence ?? 1000;
      for (const o of u.ops) events.push({ t, kind: "op", utt, op: o.op, span: [-1, -1] });
      return;
    }
    const start = t;
    words.forEach((_, i) => events.push({ t: start + i * WORD_MS, kind: "word", utt, i }));
    for (const o of u.ops) {
      const [, end] = phraseRange(words, o.at);
      const span = phraseRange(words, o.span ?? o.at);
      events.push({ t: start + end * WORD_MS + FAST_LANE_MS, kind: "op", utt, op: o.op, span });
    }
    const uttEnd = start + words.length * WORD_MS;
    events.push({ t: uttEnd + SLOW_LANE_MS, kind: "settle", utt });
    t = uttEnd + GAP_BETWEEN_UTTERANCES;
  });
  events.sort((a, b) => a.t - b.t);
  return { events, duration: t + 2500 };
}

export const TIMELINE = compile();

// ---- Session model ----

export interface MNode { id: string; label: string; kind: NodeKind; col: number; row: number; status: Status; utt: number; span: [number, number]; changedAt: number; revokedAt?: number }
export interface MEdge { id: string; from: string; to: string; label: string; status: Status; utt: number; span: [number, number]; changedAt: number; revokedAt?: number }
export interface MReq { id: string; text: string; quality: boolean; metric?: string; utt: number; span: [number, number]; changedAt: number }
export interface MDecision { id: string; text: string; because: string; about: string; changedAt: number }
export interface MGap { id: string; text: string; about: string; rule: string; open: boolean; changedAt: number }
export interface MLater { id: string; text: string; about: string }

export interface Model {
  context?: string;
  nodes: Map<string, MNode>;
  edges: Map<string, MEdge>;
  reqs: MReq[];
  decisions: MDecision[];
  gaps: MGap[];
  later: MLater[];
  utt: number; // current utterance
  wordsShown: number; // words of the current utterance spoken so far
  lastSpan?: { utt: number; span: [number, number]; at: number };
}

/** Fold the timeline up to `now`. `autoSettle` false leaves proposals for the user to accept. */
export function modelAt(now: number, opts: { autoSettle: boolean; accepted: Set<string>; dismissed: Set<string> }): Model {
  const m: Model = { nodes: new Map(), edges: new Map(), reqs: [], decisions: [], gaps: [], later: [], utt: 0, wordsShown: 0 };
  for (const ev of TIMELINE.events) {
    if (ev.t > now) break;
    if (ev.kind === "word") {
      m.utt = ev.utt;
      m.wordsShown = ev.i + 1;
      continue;
    }
    if (ev.kind === "settle") {
      if (!opts.autoSettle) continue;
      for (const x of [...m.nodes.values(), ...m.edges.values()]) {
        if (x.utt === ev.utt && x.status === "proposed") {
          x.status = "decided";
          x.changedAt = ev.t;
        }
      }
      continue;
    }
    const op = ev.op;
    const quote = ev.span[0] >= 0 ? WORDS[ev.utt]!.slice(ev.span[0], ev.span[1] + 1).join(" ") : "";
    if (ev.span[0] >= 0) m.lastSpan = { utt: ev.utt, span: ev.span, at: ev.t };
    switch (op.k) {
      case "context":
        m.context = op.name;
        break;
      case "req":
        m.reqs.push({ id: op.id, text: op.text, quality: !!op.quality, utt: ev.utt, span: ev.span, changedAt: ev.t });
        break;
      case "metric": {
        const r = m.reqs.find((x) => x.id === op.id);
        if (r) { r.metric = op.metric; r.changedAt = ev.t; }
        break;
      }
      case "node":
        m.nodes.set(op.id, { ...op, status: "proposed", utt: ev.utt, span: ev.span, changedAt: ev.t });
        break;
      case "edge":
        m.edges.set(op.id, { ...op, status: "proposed", utt: ev.utt, span: ev.span, changedAt: ev.t });
        break;
      case "revoke":
        for (const id of op.ids) {
          const x = m.nodes.get(id) ?? m.edges.get(id);
          if (x) { x.status = "revoked"; x.revokedAt = ev.t; x.changedAt = ev.t; }
        }
        break;
      case "decision":
        m.decisions.push({ id: op.id, text: op.text, about: op.about, because: quote, changedAt: ev.t });
        break;
      case "gap":
        m.gaps.push({ ...op, open: true, changedAt: ev.t });
        break;
      case "resolve": {
        const g = m.gaps.find((x) => x.id === op.id);
        if (g) { g.open = false; g.changedAt = ev.t; }
        break;
      }
      case "later":
        m.later.push({ id: op.id, text: op.text, about: op.about });
        break;
    }
  }
  // Accept / dismiss (suggest-and-accept variant).
  for (const x of [...m.nodes.values(), ...m.edges.values()]) {
    if (x.status !== "proposed") continue;
    if (opts.accepted.has(x.id)) x.status = "decided";
    else if (opts.dismissed.has(x.id)) { x.status = "revoked"; x.revokedAt = -1e9; }
  }
  // An edge cannot outlive an endpoint.
  for (const e of m.edges.values()) {
    const a = m.nodes.get(e.from), b = m.nodes.get(e.to);
    if (e.status !== "revoked" && (!a || !b || a.status === "revoked" || b.status === "revoked")) {
      e.status = "revoked";
      e.revokedAt = Math.max(a?.revokedAt ?? 0, b?.revokedAt ?? 0);
    }
  }
  return m;
}

export function quoteOf(utt: number, span: [number, number]): string {
  if (span[0] < 0) return "";
  return WORDS[utt]!.slice(span[0], span[1] + 1).join(" ");
}
