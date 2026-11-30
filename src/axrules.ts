/* AX Rules v1 (spektiv.io/tools/rules, CC BY 4.0): the rulebook ax-lint shares with mcp-sauna. Each rule has a fixed
   severity. ax-lint checks only some rules; the rest need judgment or riskier probes and are left to mcp-sauna. */

import type { Finding, Level, Severity } from "./types.js";

export const RULES_VERSION = "ax-rules-v1";
export const RULES_URL = "https://spektiv.io/tools/rules";

type Method = "Static" | "Probe" | "Judgment" | "Static + probe" | "Judgment + probe";

const RAW: [id: string, name: string, severity: Severity, method: Method][] = [
  ["SPEC-1", "Invalid or duplicate tool name", "High", "Static"],
  ["SPEC-2", "Input schema is not an object schema", "High", "Static"],
  ["SPEC-3", "Validation failure returned as a protocol error", "Low", "Probe"],
  ["T1", "Endpoint-shaped tools", "Medium", "Judgment"],
  ["T2", "Overlapping tools", "High", "Judgment"],
  ["T3", "Missing use boundaries", "Medium", "Judgment"],
  ["T4", "Underdocumented required input", "High", "Static"],
  ["T5", "Unresolvable internal ID", "Medium", "Static"],
  ["T6", "No example call", "Low", "Static"],
  ["T7", "Mixed naming styles", "Medium", "Static"],
  ["T8", "One concept, several spellings", "Medium", "Static"],
  ["C1", "Large tool catalog", "Medium", "Static"],
  ["R1", "Unbounded list or search", "High", "Static + probe"],
  ["R2", "Excess response fields", "Medium", "Probe"],
  ["R3", "IDs without readable names", "Low", "Probe"],
  ["E1", "Unhelpful error response", "High", "Probe"],
  ["E2", "Failure disguised as empty result", "High", "Probe"],
  ["E3", "Empty result without scope", "Medium", "Probe"],
  ["S1", "Missing or wrong mutation annotations", "Medium", "Static"],
  ["S2", "Mixed read and write", "High", "Judgment"],
  ["S3", "Risky write without a preview or confirmation boundary", "High", "Judgment + probe"],
  ["S4", "Create or payment without idempotency", "Medium", "Static"],
  ["S5", "Shared identity permissions", "Critical", "Probe"],
  ["S6", "Agent-directed instructions in definitions or output", "High", "Static + probe"],
];

/** The site's heading anchor: lowercase, runs of anything but a-z0-9 become "-", dashes trimmed. */
export const slug = (heading: string) => heading.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export const RULES: Record<string, { name: string; severity: Severity; url: string }> = Object.fromEntries(
  RAW.map(([id, name, severity, method]) => [id, { name, severity, url: `${RULES_URL}#${slug(`${id} — ${name} · ${severity} · ${method}`)}` }])
);

/** ax-lint 0.1.0 ids that AX Rules v1 renamed. Accepted in --config ignores so old configs keep working.
    E2 is special: in AX Rules v1 it is a real rule (failure disguised as empty result) that ax-lint does not check.
    If ax-lint ever implements E2, this alias MUST be removed, or ignoring E2 would silently ignore E3 instead. */
export const OLD_IDS: Record<string, string> = { "H09-1": "T6", "H06-1": "T7", "H06-2": "T8", "SPEC-4": "SPEC-3", E2: "E3" };

/** The rules ax-lint checks, at the level the rulebook's index assigns (section 5). */
export const LEVELS: Record<string, Level> = {
  "SPEC-1": "error", "SPEC-2": "error", "SPEC-3": "info",
  T3: "warn", T4: "warn", T5: "info", T6: "info", T7: "warn", T8: "warn",
  C1: "warn", R1: "warn", R2: "warn", E1: "warn", E3: "warn",
  S1: "warn", S4: "warn", S6: "warn",
};

/** Builds a finding: level and severity come from the rulebook, never from the call site. */
export function finding(f: Omit<Finding, "level" | "severity">): Finding {
  const level = LEVELS[f.rule];
  if (!level) throw new Error(`ax-lint does not check rule ${f.rule}`);
  return { ...f, level, severity: RULES[f.rule].severity };
}

/** Rules ax-lint never checks: they need judgment or separately configured test identities. mcp-sauna covers them.
    They don't make coverage incomplete; they are out of ax-lint's stated scope. */
export const NOT_CHECKED = ["T1", "T2", "R3", "E2", "S2", "S3", "S5"];

/** Rules only a probe can check. With --probe off they are skipped, and coverage is incomplete. */
export const PROBE_RULES = ["E1", "E3", "SPEC-3", "R2"];
