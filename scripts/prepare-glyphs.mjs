#!/usr/bin/env node
/**
 * Reads frontend/public/architecture-glyphs/sources/*.excalidrawlib and
 * frontend/src/shared/glyphs/architecture-glyphs/manifest.json, writes glyphs.prepared.json.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourcesDir = path.join(root, "frontend/public/architecture-glyphs/sources");
const manifestPath = path.join(root, "frontend/src/shared/glyphs/architecture-glyphs/manifest.json");
const outPath = path.join(root, "frontend/src/shared/glyphs/architecture-glyphs/glyphs.prepared.json");

function bboxOfElements(elements) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    const x = el.x ?? 0;
    const y = el.y ?? 0;
    const w = el.width ?? 0;
    const h = el.height ?? 0;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
    if (el.points && Array.isArray(el.points)) {
      for (const pt of el.points) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        minX = Math.min(minX, x + pt[0]);
        minY = Math.min(minY, y + pt[1]);
        maxX = Math.max(maxX, x + pt[0]);
        maxY = Math.max(maxY, y + pt[1]);
      }
    }
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, width: 100, height: 80 };
  return { minX, minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

function normalizeElements(elements, { stripText = false } = {}) {
  const filtered = stripText ? elements.filter((el) => el.type !== "text") : elements;
  if (filtered.length === 0) return normalizeElements(elements, { stripText: false });

  const { minX, minY } = bboxOfElements(filtered);
  return filtered.map((el) => {
    const next = structuredClone(el);
    next.x = (next.x ?? 0) - minX;
    next.y = (next.y ?? 0) - minY;
    delete next.version;
    delete next.versionNonce;
    delete next.seed;
    delete next.index;
    delete next.boundElementIds;
    delete next.boundElements;
    delete next.containerId;
    delete next.updated;
    delete next.link;
    delete next.frameId;
    if (next.points && Array.isArray(next.points)) {
      next.points = next.points.map((pt) =>
        Array.isArray(pt) && pt.length >= 2 ? [pt[0], pt[1]] : pt
      );
    }
    return next;
  });
}

function scaleElements(elements, maxW, maxH) {
  const box = bboxOfElements(elements);
  const scale = Math.min(1, maxW / box.width, maxH / box.height);
  if (scale >= 0.999) return elements;
  return elements.map((el) => {
    const next = { ...el };
    next.x = (next.x ?? 0) * scale;
    next.y = (next.y ?? 0) * scale;
    if (typeof next.width === "number") next.width *= scale;
    if (typeof next.height === "number") next.height *= scale;
    if (next.points && Array.isArray(next.points)) {
      next.points = next.points.map((pt) =>
        Array.isArray(pt) && pt.length >= 2 ? [pt[0] * scale, pt[1] * scale] : pt
      );
    }
    return next;
  });
}

function slugify(prefix, label) {
  const base = String(label)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${prefix}.${base || "item"}`;
}

function labelFromItem(item) {
  if (item.name && String(item.name).trim()) return String(item.name).trim();
  const text = item.elements?.find((e) => e.type === "text" && e.text);
  if (text?.text) return String(text.text).trim();
  return "";
}

function builtinPlaceholder() {
  return [
    {
      type: "rectangle",
      x: 0,
      y: 0,
      width: 200,
      height: 88,
      strokeColor: "#94a3b8",
      backgroundColor: "#f1f5f9",
      fillStyle: "solid",
      strokeStyle: "dashed",
      strokeWidth: 1,
      roughness: 0,
      roundness: { type: 3 }
    }
  ];
}

/** v1 `library[]` or v2 `libraryItems[].elements`. */
function loadSourceItems(filePath) {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (Array.isArray(raw.library) && raw.library.length > 0) {
    return raw.library.map((elements, i) => ({
      elements,
      label: `item-${i}`
    }));
  }
  if (Array.isArray(raw.libraryItems) && raw.libraryItems.length > 0) {
    return raw.libraryItems.map((li) => ({
      elements: li.elements ?? [],
      label: labelFromItem(li)
    }));
  }
  return [];
}

function prepareGlyph(glyphId, elements, spec, label) {
  const maxW = spec.maxFootprint?.width ?? spec.defaultSize?.width;
  const maxH = spec.maxFootprint?.height ?? spec.defaultSize?.height;
  let normalized = normalizeElements(elements, { stripText: spec.stripText ?? false });
  if (maxW && maxH) normalized = scaleElements(normalized, maxW, maxH);
  const box = bboxOfElements(normalized);
  return {
    glyphId,
    glyph: {
      elements: normalized,
      width: spec.defaultSize?.width ?? box.width,
      height: spec.defaultSize?.height ?? box.height,
      label: label || undefined
    }
  };
}

function glyphAllowedInLabelIndex(glyphId, prefixes) {
  if (!prefixes?.length) return true;
  return prefixes.some((p) => glyphId.startsWith(p));
}

function buildLabelIndex(glyphs, extraAliases = [], labelIndexPrefixes = null) {
  const needles = new Map();

  for (const [glyphId, g] of Object.entries(glyphs)) {
    if (!glyphAllowedInLabelIndex(glyphId, labelIndexPrefixes)) continue;
    if (!g.label) continue;
    const label = g.label.toLowerCase();
    needles.set(label, glyphId);
    const words = label.split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
    for (const w of words) {
      if (!needles.has(w)) needles.set(w, glyphId);
    }
    const slug = glyphId.includes(".") ? glyphId.split(".").slice(1).join(" ") : glyphId;
    for (const part of slug.split(/[-.]+/).filter((w) => w.length >= 4)) {
      if (!needles.has(part)) needles.set(part, glyphId);
    }
  }

  for (const { match, glyph } of extraAliases) {
    for (const m of match) {
      needles.set(m.toLowerCase(), glyph);
    }
  }

  return [...needles.entries()]
    .sort((a, b) => b[0].length - a[0].length)
    .map(([needle, glyphId]) => [needle, glyphId]);
}

function main() {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const glyphs = {};

  for (const [glyphId, spec] of Object.entries(manifest.glyphs ?? {})) {
    if (spec.builtin === "placeholder") {
      const elements = builtinPlaceholder();
      const box = bboxOfElements(elements);
      glyphs[glyphId] = {
        elements,
        width: spec.defaultSize?.width ?? box.width,
        height: spec.defaultSize?.height ?? box.height
      };
      continue;
    }
    const srcName = spec.sourceFile;
    if (!srcName || spec.libraryIndex == null) {
      console.warn(`skip ${glyphId}: incomplete spec`);
      continue;
    }
    const srcPath = path.join(sourcesDir, srcName);
    if (!fs.existsSync(srcPath)) {
      console.warn(`skip ${glyphId}: missing ${srcPath}`);
      continue;
    }
    const items = loadSourceItems(srcPath);
    const item = items[spec.libraryIndex];
    if (!item?.elements?.length) {
      console.warn(`skip ${glyphId}: libraryIndex ${spec.libraryIndex} out of range in ${srcName}`);
      continue;
    }
    const { glyph } = prepareGlyph(glyphId, item.elements, spec, item.label);
    glyphs[glyphId] = glyph;
    console.log(`prepared ${glyphId} from ${srcName}[${spec.libraryIndex}]`);
  }

  const seenIds = new Set(Object.keys(glyphs));
  for (const spec of manifest.autoIndex ?? []) {
    const srcPath = path.join(sourcesDir, spec.sourceFile);
    if (!fs.existsSync(srcPath)) {
      console.warn(`skip autoIndex ${spec.sourceFile}: missing`);
      continue;
    }
    const items = loadSourceItems(srcPath);
    let count = 0;
    for (const item of items) {
      if (!item.elements?.length) continue;
      const label = item.label || `item-${count}`;
      let glyphId = slugify(spec.prefix, label);
      if (seenIds.has(glyphId)) {
        let n = 2;
        while (seenIds.has(`${glyphId}-${n}`)) n++;
        glyphId = `${glyphId}-${n}`;
      }
      seenIds.add(glyphId);
      const { glyph } = prepareGlyph(glyphId, item.elements, spec, label);
      glyphs[glyphId] = glyph;
      count++;
    }
    console.log(`autoIndex ${spec.sourceFile}: ${count} glyphs (${spec.prefix}.*)`);
  }

  const labelIndex = buildLabelIndex(
    glyphs,
    manifest.resolve?.labelAliases ?? [],
    manifest.resolve?.labelIndexPrefixes ?? null
  );

  const prepared = {
    version: 1,
    glyphs,
    labelIndex
  };

  fs.writeFileSync(outPath, JSON.stringify(prepared));
  const kb = Math.round(fs.statSync(outPath).size / 1024);
  console.log(`wrote ${outPath} (${Object.keys(glyphs).length} glyphs, ${labelIndex.length} label needles, ${kb} KB)`);
}

main();
