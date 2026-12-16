// Prototype only: shared pen for the whiteboard prototypes. rough.js strokes cached by rounded
// geometry with fixed seeds (so nothing wobbles between frames), Virgil handwriting, hidden dock.
import rough from "roughjs";

// A URL, not a ?url import: that would be one more module request at the end of the chain.
const virgil = new URL("./fonts/Virgil-Regular.woff2", import.meta.url).href;

export const INK = "#1e1e1e", GRAY = "#868e96", BLUE = "#1971c2", RED = "#e03131", GREEN = "#2f9e44", ORANGE = "#e8590c";
export const HAND = "Virgil, 'Comic Sans MS', cursive";

const style = document.createElement("style");
style.textContent = `
@font-face { font-family: Virgil; src: url(${virgil}) format("woff2"); }
html, body, #root { margin: 0; height: 100%; background: #fff; overflow: hidden; }
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
.ink-stage { position: fixed; inset: 0; }
.ink-stage svg { width: 100%; height: 100%; display: block; }
.ink-zoom { cursor: zoom-in; }
.ink-crumb { cursor: pointer; }
.ink-crumb:hover { fill: ${INK}; }
.ink-sub { position: fixed; left: 50%; bottom: 34px; transform: translateX(-50%); max-width: 70ch; text-align: center;
  font-size: 15px; line-height: 22px; color: #495057; transition: opacity 600ms ease-out; pointer-events: none; }
.ink-dock-zone { position: fixed; left: 0; right: 0; bottom: 0; height: 90px; }
.ink-dock { position: fixed; left: 50%; bottom: 14px; transform: translate(-50%, 8px); opacity: 0; display: flex; gap: 8px; align-items: center;
  padding: 6px 10px; border-radius: 10px; background: #fff; box-shadow: 0 0 0 1px #e9ecef, 0 6px 18px rgba(0,0,0,.08);
  font-size: 12px; color: ${GRAY}; transition: opacity 200ms ease-out, transform 200ms cubic-bezier(.23,1,.32,1); }
.ink-dock-zone:hover .ink-dock, .ink-dock:focus-within { opacity: 1; transform: translate(-50%, 0); }
.ink-dock button { font: inherit; color: ${INK}; background: #f1f3f5; border: 0; border-radius: 6px; padding: 4px 10px; cursor: pointer; }
.ink-dock input { width: 320px; accent-color: ${BLUE}; }
`;
document.head.appendChild(style);

// ---------- rough.js drawing, cached by rounded geometry ----------
export const gen = rough.generator();
export type P = { d: string; stroke: string; strokeWidth: number; fill?: string };
const cache = new Map<string, P[]>();
export function rp(key: string, make: () => ReturnType<typeof gen.line>): P[] {
  let v = cache.get(key);
  if (!v) {
    if (cache.size > 4000) cache.clear();
    v = gen.toPaths(make()) as P[];
    cache.set(key, v);
  }
  return v;
}
export const seedOf = (s: string) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return (h % 2 ** 31) + 1; };
export const k = (...n: number[]) => n.map((x) => Math.round(x)).join(",");

export function Paths({ ps, opacity = 1 }: { ps: P[]; opacity?: number }) {
  return <g opacity={opacity}>{ps.map((p, i) => <path key={i} d={p.d} stroke={p.stroke} strokeWidth={p.strokeWidth} fill={p.fill ?? "none"} strokeLinecap="round" />)}</g>;
}

export function Arrow({ id, x1, y1, x2, y2, color, dashed, width = 1.4 }: { id: string; x1: number; y1: number; x2: number; y2: number; color: string; dashed?: boolean; width?: number }) {
  const seed = seedOf(id);
  const o = { seed, stroke: color, strokeWidth: width, roughness: 1, bowing: 1.2, strokeLineDash: dashed ? [7, 7] : undefined };
  const a = Math.atan2(y2 - y1, x2 - x1), L = 13, s = 0.45;
  const shaft = rp(`l${id}${color}${k(x1, y1, x2, y2)}`, () => gen.line(x1, y1, x2, y2, o));
  const h1 = rp(`h1${id}${color}${k(x2, y2, a * 100)}`, () => gen.line(x2, y2, x2 - L * Math.cos(a - s), y2 - L * Math.sin(a - s), { ...o, strokeLineDash: undefined }));
  const h2 = rp(`h2${id}${color}${k(x2, y2, a * 100)}`, () => gen.line(x2, y2, x2 - L * Math.cos(a + s), y2 - L * Math.sin(a + s), { ...o, strokeLineDash: undefined }));
  return <Paths ps={[...shaft, ...h1, ...h2]} />;
}

export function Hand({ x, y, size = 16, color = INK, anchor = "start", children, opacity = 1, halo = true, onClick, className }: {
  x: number; y: number; size?: number; color?: string; anchor?: "start" | "middle" | "end"; children: React.ReactNode; opacity?: number; halo?: boolean; onClick?: () => void; className?: string;
}) {
  return (
    <text x={x} y={y} fontSize={size} fill={color} textAnchor={anchor} fontFamily={HAND} opacity={opacity} onClick={onClick} className={className}
      style={halo ? { paintOrder: "stroke", stroke: "#fff", strokeWidth: 5, strokeLinejoin: "round" } : undefined}>{children}</text>
  );
}

// Where text beside an arrow goes: side 1 is above (or right of a vertical line), -1 below.
// The anchor makes the text grow away from the line, so it never runs across it.
export function beside(x1: number, y1: number, x2: number, y2: number, side: 1 | -1, gap = 9) {
  const L = Math.hypot(x2 - x1, y2 - y1) || 1;
  let nx = -(y2 - y1) / L, ny = (x2 - x1) / L;
  if (ny > 0.3 || (Math.abs(ny) <= 0.3 && nx < 0)) { nx = -nx; ny = -ny; }
  nx *= side; ny *= side;
  const anchor: "start" | "middle" | "end" = nx > 0.12 ? "start" : nx < -0.12 ? "end" : "middle";
  return { x: (x1 + x2) / 2 + nx * gap, y: (y1 + y2) / 2 + ny * gap + (ny > 0.3 ? 12 : Math.abs(ny) <= 0.3 ? 5 : 0), anchor };
}


/** A margin note: handwriting with a bowed pen arrow from its first lines to the nearest side of what it is about. */
export function Note({ id, lines, at, to, color = RED }: { id: string; lines: string[]; at: { x: number; y: number }; to: { x: number; y: number; w: number; h: number }; color?: string }) {
  const q = to;
  const width = Math.max(...lines.map((l) => l.length)) * 9.2;
  const top = at.y - 18, bottom = at.y + (lines.length - 1) * 22 + 8;
  let sx: number, sy: number, ex: number, ty: number;
  if (q.y > bottom || q.y + q.h < top) {
    // Target above or below: leave from the note's top or bottom edge, land on the facing side.
    const below = q.y > bottom;
    sx = Math.max(at.x + 10, Math.min(at.x + width - 10, q.x + q.w / 2));
    sy = below ? bottom + 6 : top - 6;
    ex = Math.max(q.x + 6, Math.min(q.x + q.w - 6, sx));
    ty = below ? q.y - 4 : q.y + q.h + 4;
  } else {
    // Beside it: leave from the side facing the target, land on its near edge.
    const right = q.x + q.w / 2 > at.x + width;
    sx = right ? at.x + width + 8 : at.x - 8;
    sy = at.y + (lines.length - 1) * 11 - 5;
    ex = right ? q.x - 4 : q.x + q.w + 4;
    ty = q.y + q.h / 2;
  }
  const mx = (sx + ex) / 2 - (ty - sy) * 0.12, my = (sy + ty) / 2 + Math.abs(ex - sx) * 0.12;
  const curve = rp(`note${id}${color}${k(sx, sy, ex, ty)}`, () => gen.curve([[sx, sy], [mx, my], [ex, ty]], { seed: seedOf(id), stroke: color, strokeWidth: 1.5, roughness: 0.9 }));
  const a = Math.atan2(ty - my, ex - mx);
  const head = rp(`noteh${id}${color}${k(ex, ty, a * 100)}`, () => gen.linearPath([[ex - 12 * Math.cos(a - 0.5), ty - 12 * Math.sin(a - 0.5)], [ex, ty], [ex - 12 * Math.cos(a + 0.5), ty - 12 * Math.sin(a + 0.5)]], { seed: seedOf(id) + 1, stroke: color, strokeWidth: 1.5, roughness: 0.6 }));
  return (
    <g>
      {lines.map((l, i) => <Hand key={i} x={at.x} y={at.y + i * 22} size={16} color={color}>{l}</Hand>)}
      <Paths ps={[...curve, ...head]} />
    </g>
  );
}
