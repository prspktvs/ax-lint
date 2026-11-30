import { OLD_IDS } from "./axrules.js";
import type { Finding } from "./types.js";

/* --config handling. */

export type Ignore = Record<string, string | { tools?: string[]; reason: string }>;
/** Drops ignored findings. Old ax-lint 0.1 ids (H09-1, H06-1, H06-2, SPEC-4, E2) still work as aliases; an entry under
    the new id wins over one under the old id. */
export function applyIgnores(fs: Finding[], raw: Ignore = {}): Finding[] {
  const ignore: Ignore = {};
  for (const [k, v] of Object.entries(raw)) if (OLD_IDS[k] && !(OLD_IDS[k] in raw)) ignore[OLD_IDS[k]] = v;
  for (const [k, v] of Object.entries(raw)) if (!OLD_IDS[k]) ignore[k] = v;
  return fs.filter((f) => {
    const rule = ignore[f.rule];
    if (!rule) return true;
    if (typeof rule === "string" || !rule.tools) return false;
    return !(f.tool && rule.tools.includes(f.tool));
  });
}
