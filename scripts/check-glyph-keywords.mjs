#!/usr/bin/env node
/**
 * Ensures each byKeyword phrase maps to exactly one glyph in manifest.json.
 * Exits 1 on conflict (for CI).
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(
  root,
  "frontend/src/shared/glyphs/architecture-glyphs/manifest.json"
);

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const seen = new Map();
const conflicts = [];

for (const rule of manifest.resolve?.byKeyword ?? []) {
  for (const phrase of rule.match) {
    const key = phrase.toLowerCase();
    if (seen.has(key) && seen.get(key) !== rule.glyph) {
      conflicts.push({ phrase: key, a: seen.get(key), b: rule.glyph });
    } else if (!seen.has(key)) {
      seen.set(key, rule.glyph);
    }
  }
}

if (conflicts.length > 0) {
  console.error("glyph keyword conflicts:");
  for (const c of conflicts) {
    console.error(`  "${c.phrase}" → ${c.a} vs ${c.b}`);
  }
  process.exit(1);
}

console.log(`ok: ${seen.size} unique byKeyword phrases, 0 conflicts`);
