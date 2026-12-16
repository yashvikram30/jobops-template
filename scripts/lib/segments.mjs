/**
 * segments.mjs: read profile/segments.yaml, the on/off switches for optional segments (the user, 2026-12-04).
 * Missing, unreadable or any value other than `true` means OFF. Never infer consent.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FILE = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "profile", "segments.yaml");

export function segmentEnabled(name) {
  try {
    const m = readFileSync(FILE, "utf8").split("\n").map((l) => l.replace(/#.*$/, "").trim()).find((l) => l.startsWith(`${name}:`));
    return !!m && m.slice(name.length + 1).trim() === "true";
  } catch { return false; }
}
