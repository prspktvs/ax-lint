import { HEURISTICS } from "./heuristics.js";
import { NOT_CHECKED, PROBE_RULES, RULES, RULES_URL, RULES_VERSION } from "./axrules.js";
import type { Finding, Level, ServerSnapshot, Skip, Summary } from "./types.js";
import { VERSION } from "./connect.js";

const ORDER: Record<Level, number> = { error: 0, warn: 1, info: 2 };
export const sortFindings = (fs: Finding[]) => [...fs].sort((a, b) => ORDER[a.level] - ORDER[b.level] || a.rule.localeCompare(b.rule) || (a.tool ?? "").localeCompare(b.tool ?? ""));

/** AX Rules v1 §3: the most severe finding names the label; any skipped check that applied makes coverage incomplete.
    Uses severity, never level. With probes off, the probe-only rules count as skipped. */
export function summarize(fs: Finding[], skipped: Skip[], probed: boolean): Summary {
  const all = probed ? skipped : [{ rules: [...PROBE_RULES], reason: "probes off (run with --probe on a server you own)" }, ...skipped];
  const has = (sev: string) => fs.some((f) => f.severity === sev);
  const label = has("Critical") ? "Do not ship" : has("High") ? "Fix before production" : has("Medium") ? "Fix soon" : has("Low") ? "Polish" : "No findings in scope";
  return { label, coverage: all.length ? "incomplete" : "complete", skipped: all };
}

const NOT_CHECKED_NOTE = `Not checked by ax-lint: ${NOT_CHECKED.join(", ")} need judgment or test identities; mcp-sauna covers them.`;

/** Compact skipped lines: tools skipped for the same rules and reason share a line. */
function skippedLines(sk: Skip[]): string[] {
  const groups = new Map<string, string[]>();
  for (const k of sk) {
    const key = `${k.rules.join(", ")}: ${k.reason}`;
    groups.set(key, [...(groups.get(key) ?? []), ...(k.tool ? [k.tool] : [])]);
  }
  return [...groups].map(([key, tools]) => `  skipped ${key}${tools.length ? ` (${tools.join(", ")})` : ""}`);
}

export function text(s: ServerSnapshot, fs: Finding[], probed: boolean, sum: Summary = summarize(fs, [], probed)): string {
  const lines = [`ax-lint ${VERSION} (${RULES_VERSION}): ${s.name ?? "server"} ${s.version ?? ""} (${s.tools.length} tools${s.era ? `, ${s.era} protocol` : ""}${probed ? ", probed" : ", definitions only"})`, ""];
  for (const f of sortFindings(fs)) {
    const h = HEURISTICS[f.heuristic];
    lines.push(`${f.level.toUpperCase().padEnd(5)} ${f.rule.padEnd(6)} ${f.tool ? f.tool + ": " : ""}${f.message}`);
    lines.push(`      evidence: ${f.evidence}`);
    lines.push(`      fix: ${f.fix}`);
    lines.push(`      ${f.rule} ${RULES[f.rule]?.name ?? ""} · ${f.severity}: ${RULES[f.rule]?.url ?? RULES_URL}`);
    lines.push(`      ${f.heuristic} ${h?.title ?? ""}: ${h?.url ?? ""}`, "");
  }
  const n = (l: Level) => fs.filter((f) => f.level === l).length;
  lines.push(fs.length ? `${n("error")} errors, ${n("warn")} warnings, ${n("info")} info.` : "No findings.");
  lines.push(...skippedLines(sum.skipped));
  lines.push(NOT_CHECKED_NOTE);
  lines.push(`Summary: ${sum.label} · coverage: ${sum.coverage} (${RULES_VERSION})`);
  lines.push("Findings describe the interface an agent sees. They are not a score: measure task success with evals.");
  return lines.join("\n");
}

export const json = (s: ServerSnapshot, fs: Finding[], sum: Summary) =>
  JSON.stringify(
    {
      tool: "ax-lint",
      version: VERSION,
      rules_version: RULES_VERSION,
      server: { name: s.name, version: s.version, era: s.era, tools: s.tools.length },
      summary: { ...sum, not_checked: { rules: NOT_CHECKED, note: NOT_CHECKED_NOTE } },
      findings: sortFindings(fs).map((f) => ({ ...f, url: HEURISTICS[f.heuristic]?.url, rule_url: RULES[f.rule]?.url })),
    },
    null,
    2
  );

/** SARIF 2.1.0, so GitHub code scanning shows findings. MCP findings have no source line; they anchor to a config path. */
export function sarif(s: ServerSnapshot, fs: Finding[], sum: Summary, artifact = ".ax-lint.json") {
  const rules = [...new Map(fs.map((f) => [f.rule, f])).values()].map((f) => ({
    id: f.rule,
    name: RULES[f.rule]?.name,
    shortDescription: { text: `${f.rule} ${RULES[f.rule]?.name ?? ""} (${f.heuristic} ${HEURISTICS[f.heuristic]?.title ?? ""})` },
    helpUri: RULES[f.rule]?.url,
    properties: { severity: f.severity, rules_version: RULES_VERSION, heuristic: f.heuristic, heuristicUri: HEURISTICS[f.heuristic]?.url },
  }));
  return JSON.stringify(
    {
      $schema: "https://json.schemastore.org/sarif-2.1.0.json",
      version: "2.1.0",
      runs: [
        {
          tool: { driver: { name: "ax-lint", version: VERSION, informationUri: "https://github.com/prspktvs/ax-lint", properties: { rules_version: RULES_VERSION }, rules } },
          properties: { rules_version: RULES_VERSION, summary: { ...sum, not_checked: { rules: NOT_CHECKED, note: NOT_CHECKED_NOTE } } },
          results: sortFindings(fs).map((f) => ({
            ruleId: f.rule,
            level: f.level === "warn" ? "warning" : f.level === "info" ? "note" : "error",
            message: { text: `${f.tool ? f.tool + ": " : ""}${f.message} Evidence: ${f.evidence}. Fix: ${f.fix} Rule: ${RULES[f.rule]?.url} Heuristic: ${HEURISTICS[f.heuristic]?.url}` },
            properties: { severity: f.severity, heuristic: f.heuristic },
            locations: [{ physicalLocation: { artifactLocation: { uri: artifact } } }],
          })),
        },
      ],
    },
    null,
    2
  );
}
