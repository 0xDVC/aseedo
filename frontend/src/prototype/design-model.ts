// Prototype only: the shared design model, script, and geometry for the renderer prototypes.

export type Level = 0 | 1 | 2;
export type Kind = "person" | "system" | "gateway" | "service" | "cache" | "database" | "queue" | "worker" | "component";
export interface R { x: number; y: number; w: number; h: number }
export interface N { id: string; label: string; kind: Kind; tech: string; glyph: string; parent?: string; at: Partial<Record<Level, R>>; frameAt?: Level[]; frameNote?: string; zoomTo?: Level }
export interface E { id: string; from: string; to: string; label: string; rate?: string; async?: boolean }
export interface Hop { path: string[]; label: string; ms: number; async?: boolean }
export interface Walk { id: string; title: string; level: Level; budget?: number; hops: Hop[]; overGap?: string; noTargetGap?: string }

export const LEVEL_NAMES = ["System context", "URL shortener", "Link service"];
export const KIND_COLOR: Record<Kind, string> = {
  person: "#a78bfa", system: "#60a5fa", gateway: "#fbbf24", service: "#60a5fa", cache: "#f87171",
  database: "#34d399", queue: "#c084fc", worker: "#4ade80", component: "#93c5fd"
};
export const r = (x: number, y: number, w: number, h: number): R => ({ x, y, w, h });

export const NODES: N[] = [
  { id: "users", label: "Users", kind: "person", glyph: "arch.users", tech: "about 2M a day", at: { 0: r(60, 180, 190, 72), 1: r(40, 200, 200, 64) } },
  { id: "marketers", label: "Marketing", kind: "person", glyph: "arch.user", tech: "weekly click reports", at: { 0: r(60, 460, 190, 72), 1: r(40, 590, 200, 64) } },
  { id: "shortener", label: "URL Shortener", kind: "system", glyph: "arch.server", tech: "7 containers inside", at: { 0: r(560, 250, 320, 160), 1: r(260, 60, 1110, 630) }, frameAt: [1], frameNote: "system boundary", zoomTo: 1 },
  { id: "gw", label: "API Gateway", kind: "gateway", glyph: "aws.api-gateway", tech: "Envoy", parent: "shortener", at: { 1: r(300, 200, 200, 64), 2: r(40, 300, 200, 64) } },
  { id: "link", label: "Link Service", kind: "service", glyph: "aws.service", tech: "Go", parent: "shortener", at: { 1: r(560, 200, 210, 64), 2: r(280, 60, 830, 630) }, frameAt: [2], frameNote: "service internals", zoomTo: 2 },
  { id: "redis", label: "Redis", kind: "cache", glyph: "azure.azure-cache-for-redis", tech: "link cache, 24 h TTL", parent: "shortener", at: { 1: r(860, 90, 210, 64), 2: r(1190, 410, 210, 64) } },
  { id: "pg", label: "Postgres", kind: "database", glyph: "azure.azure-database-for-postgres", tech: "links, source of truth", parent: "shortener", at: { 1: r(860, 300, 210, 64), 2: r(1190, 250, 210, 64) } },
  { id: "kafka", label: "Kafka", kind: "queue", glyph: "aws.managed-streaming-for-apache-kafka", tech: "clicks topic", parent: "shortener", at: { 1: r(560, 430, 210, 64), 2: r(1190, 570, 210, 64) } },
  { id: "worker", label: "Analytics Worker", kind: "worker", glyph: "aws.batch", tech: "batches every 5 s", parent: "shortener", at: { 1: r(860, 520, 220, 64) } },
  { id: "ch", label: "ClickHouse", kind: "database", glyph: "aws.redshift", tech: "click analytics", parent: "shortener", at: { 1: r(1150, 590, 210, 64) } },
  { id: "router", label: "Router", kind: "component", glyph: "aws.route-table", tech: "HTTP handlers", parent: "link", at: { 2: r(330, 340, 190, 60) } },
  { id: "create", label: "Create Link", kind: "component", glyph: "aws.automation", tech: "validates the URL", parent: "link", at: { 2: r(560, 180, 210, 60) } },
  { id: "redirect", label: "Redirect", kind: "component", glyph: "aws.resolver", tech: "hot path", parent: "link", at: { 2: r(560, 470, 210, 60) } },
  { id: "alias", label: "Alias Generator", kind: "component", glyph: "aws.kms", tech: "7-char base62", parent: "link", at: { 2: r(840, 100, 210, 60) } },
  { id: "repo", label: "Link Repository", kind: "component", glyph: "aws.rds-instance", tech: "sqlc queries", parent: "link", at: { 2: r(840, 260, 210, 60) } },
  { id: "cacheClient", label: "Cache Client", kind: "component", glyph: "aws.elasticache", tech: "read-through", parent: "link", at: { 2: r(840, 420, 210, 60) } },
  { id: "publisher", label: "Click Publisher", kind: "component", glyph: "aws.sns", tech: "fire and forget", parent: "link", at: { 2: r(840, 580, 210, 60) } }
];
export const NODE_TYPE: Record<Kind, string> = { person: "client", system: "system", gateway: "gateway", service: "service", cache: "cache", database: "database", queue: "queue", worker: "worker", component: "component" };
// Every node names its icon, so pages never load the glyph catalog or its resolver.
export const glyphOf = (n: N) => n.glyph;
export const NODE = Object.fromEntries(NODES.map((n) => [n.id, n])) as Record<string, N>;

export const EDGES: Record<Level, E[]> = {
  0: [
    { id: "c1", from: "users", to: "shortener", label: "shorten and follow links", rate: "~4k req/s" },
    { id: "c2", from: "marketers", to: "shortener", label: "read click stats" }
  ],
  1: [
    { id: "k1", from: "users", to: "gw", label: "HTTPS", rate: "~4k/s" },
    { id: "k2", from: "gw", to: "link", label: "routes" },
    { id: "k3", from: "link", to: "redis", label: "read-through", rate: "~4k/s" },
    { id: "k4", from: "link", to: "pg", label: "stores links", rate: "~40 writes/s" },
    { id: "k5", from: "link", to: "kafka", label: "click events", async: true },
    { id: "k6", from: "kafka", to: "worker", label: "consumes", async: true },
    { id: "k7", from: "worker", to: "ch", label: "batch writes", async: true },
    { id: "k8", from: "marketers", to: "ch", label: "dashboards" }
  ],
  2: [
    { id: "m1", from: "gw", to: "router", label: "routes" },
    { id: "m2", from: "router", to: "create", label: "POST /links" },
    { id: "m3", from: "router", to: "redirect", label: "GET /:code" },
    { id: "m4", from: "create", to: "alias", label: "new code" },
    { id: "m5", from: "create", to: "repo", label: "insert" },
    { id: "m6", from: "redirect", to: "cacheClient", label: "lookup" },
    { id: "m7", from: "redirect", to: "repo", label: "on miss" },
    { id: "m8", from: "redirect", to: "publisher", label: "click" },
    { id: "m9", from: "cacheClient", to: "redis", label: "GET / SET" },
    { id: "m10", from: "repo", to: "pg", label: "SQL" },
    { id: "m11", from: "publisher", to: "kafka", label: "produce", async: true }
  ]
};

export const WALKS: Record<string, Walk> = {
  hit: {
    id: "hit", title: "Redirect, cache hit", level: 1, budget: 50,
    hops: [
      { path: ["users", "gw"], label: "GET /x7Kp over TLS", ms: 22 },
      { path: ["gw", "link"], label: "Route and rate-limit check", ms: 4 },
      { path: ["link", "redis"], label: "Look up code: hit", ms: 2 },
      { path: ["link", "kafka"], label: "Publish click event", ms: 0, async: true },
      { path: ["link", "gw", "users"], label: "302 to the long URL", ms: 3 }
    ]
  },
  miss: {
    id: "miss", title: "Redirect, cache miss", level: 1, budget: 50,
    hops: [
      { path: ["users", "gw"], label: "GET /x7Kp over TLS", ms: 22 },
      { path: ["gw", "link"], label: "Route and rate-limit check", ms: 4 },
      { path: ["link", "redis"], label: "Look up code: miss", ms: 2 },
      { path: ["link", "pg"], label: "Read the link row", ms: 22 },
      { path: ["link", "redis"], label: "Write back to cache", ms: 2 },
      { path: ["link", "kafka"], label: "Publish click event", ms: 0, async: true },
      { path: ["link", "gw", "users"], label: "302 to the long URL", ms: 3 }
    ],
    overGap: "A cache miss takes about 55 ms, over the 50 ms p99 target. Warm the cache when a link is created, or accept slower first clicks?"
  },
  create: {
    id: "create", title: "Create a link", level: 2,
    hops: [
      { path: ["gw", "router"], label: "POST /links", ms: 3 },
      { path: ["router", "create"], label: "Validate the long URL", ms: 1 },
      { path: ["create", "alias"], label: "Generate a 7-char code", ms: 1 },
      { path: ["create", "repo"], label: "Insert the link", ms: 2 },
      { path: ["repo", "pg"], label: "INSERT with unique index", ms: 9 },
      { path: ["create", "router", "gw"], label: "201 with the short link", ms: 2 }
    ],
    noTargetGap: "Creating a link has no latency target. Is 18 ms fine, or does it not matter?"
  }
};

export const SEG = 420, HOLD = 280, MORPH = 650;
export const hopDur = (h: Hop) => (h.path.length - 1) * SEG + HOLD;
export const walkDur = (w: Walk) => w.hops.reduce((s, h) => s + hopDur(h), 0);

export type Cmd = { view: Level } | { walk: string };
export const SCRIPT: { text: string; cmd: Cmd }[] = [
  { text: "Here's the big picture. Users shorten and follow links, and marketing reads the click stats.", cmd: { view: 0 } },
  { text: "Zoom into the URL shortener.", cmd: { view: 1 } },
  { text: "Walk me through a redirect.", cmd: { walk: "hit" } },
  { text: "And what happens when the cache misses?", cmd: { walk: "miss" } },
  { text: "Okay, zoom into the link service.", cmd: { view: 2 } },
  { text: "Show me creating a link.", cmd: { walk: "create" } },
  { text: "Zoom all the way back out.", cmd: { view: 0 } }
];
export const WORD = 290;
export const TL = (() => {
  let t = 600;
  const utts: { start: number; words: string[] }[] = [];
  const cmds: { t: number; cmd: Cmd }[] = [];
  for (const u of SCRIPT) {
    const words = u.text.split(" ");
    utts.push({ start: t, words });
    const ct = t + words.length * WORD + 300;
    cmds.push({ t: ct, cmd: u.cmd });
    t = ct + ("walk" in u.cmd ? walkDur(WALKS[u.cmd.walk]!) + 2000 : 2200);
  }
  return { utts, cmds, duration: t };
})();

// ---------- geometry ----------
export const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const center = (q: R) => ({ x: q.x + q.w / 2, y: q.y + q.h / 2 });
export const shrink = (q: R): R => ({ x: q.x + q.w * 0.3, y: q.y + q.h * 0.3, w: q.w * 0.4, h: q.h * 0.4 });

export function place(level: Level, n: N): { r: R; o: number; f: number } {
  const own = n.at[level];
  if (own) return { r: own, o: 1, f: n.frameAt?.includes(level) ? 1 : 0 };
  let p = n.parent ? NODE[n.parent] : undefined;
  while (p) {
    const pr = p.at[level];
    if (pr) return { r: shrink(pr), o: 0, f: 0 };
    p = p.parent ? NODE[p.parent] : undefined;
  }
  const lv = ([0, 1, 2] as Level[]).filter((l) => n.at[l]).sort((a, b) => Math.abs(a - level) - Math.abs(b - level))[0]!;
  return { r: n.at[lv]!, o: 0, f: n.frameAt?.includes(lv) ? 1 : 0 };
}

export function clip(a: R, b: R, pad = 7): [number, number, number, number] {
  const ca = center(a), cb = center(b);
  const dx = cb.x - ca.x, dy = cb.y - ca.y, len = Math.hypot(dx, dy) || 1;
  const reach = (q: R) => Math.min(dx ? q.w / 2 / Math.abs(dx) : Infinity, dy ? q.h / 2 / Math.abs(dy) : Infinity) * len + pad;
  const ra = reach(a), rb = reach(b);
  return [ca.x + (dx / len) * ra, ca.y + (dy / len) * ra, cb.x - (dx / len) * rb, cb.y - (dy / len) * rb];
}

export function walkState(w: Walk, elapsed: number) {
  let t = elapsed;
  for (let i = 0; i < w.hops.length; i++) {
    const d = hopDur(w.hops[i]!);
    if (t < d) {
      const segs = w.hops[i]!.path.length - 1;
      const moving = t < segs * SEG;
      return { hop: i, seg: moving ? Math.floor(t / SEG) : segs - 1, segT: moving ? (t % SEG) / SEG : 1, arrived: !moving, done: false };
    }
    t -= d;
  }
  return { hop: w.hops.length - 1, seg: 0, segT: 1, arrived: true, done: true };
}

