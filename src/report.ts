import { HEURISTICS } from "./heuristics.js";
import type { Finding, Level, ServerSnapshot } from "./types.js";
import { VERSION } from "./connect.js";

const ORDER: Record<Level, number> = { error: 0, warn: 1, info: 2 };
export const sortFindings = (fs: Finding[]) => [...fs].sort((a, b) => ORDER[a.level] - ORDER[b.level] || a.rule.localeCompare(b.rule) || (a.tool ?? "").localeCompare(b.tool ?? ""));

export function text(s: ServerSnapshot, fs: Finding[], probed: boolean): string {
  const lines = [`ax-lint ${VERSION}: ${s.name ?? "server"} ${s.version ?? ""} (${s.tools.length} tools${s.era ? `, ${s.era} protocol` : ""}${probed ? ", probed" : ", definitions only"})`, ""];
  for (const f of sortFindings(fs)) {
    const h = HEURISTICS[f.heuristic];
    lines.push(`${f.level.toUpperCase().padEnd(5)} ${f.rule.padEnd(6)} ${f.tool ? f.tool + ": " : ""}${f.message}`);
    lines.push(`      evidence: ${f.evidence}`);
    lines.push(`      fix: ${f.fix}`);
    lines.push(`      ${f.heuristic} ${h?.title ?? ""}: ${h?.url ?? ""}`, "");
  }
  const n = (l: Level) => fs.filter((f) => f.level === l).length;
  lines.push(fs.length ? `${n("error")} errors, ${n("warn")} warnings, ${n("info")} info.` : "No findings.");
  lines.push("Findings describe the interface an agent sees. They are not a score: measure task success with evals.");
  return lines.join("\n");
}

export const json = (s: ServerSnapshot, fs: Finding[]) =>
  JSON.stringify({ tool: "ax-lint", version: VERSION, server: { name: s.name, version: s.version, era: s.era, tools: s.tools.length }, findings: sortFindings(fs).map((f) => ({ ...f, url: HEURISTICS[f.heuristic]?.url })) }, null, 2);

/** SARIF 2.1.0, so GitHub code scanning shows findings. MCP findings have no source line; they anchor to a config path. */
export function sarif(s: ServerSnapshot, fs: Finding[], artifact = ".ax-lint.json") {
  const rules = [...new Map(fs.map((f) => [f.rule, f])).values()].map((f) => ({
    id: f.rule,
    shortDescription: { text: `${f.rule} (${f.heuristic} ${HEURISTICS[f.heuristic]?.title ?? ""})` },
    helpUri: HEURISTICS[f.heuristic]?.url,
  }));
  return JSON.stringify(
    {
      $schema: "https://json.schemastore.org/sarif-2.1.0.json",
      version: "2.1.0",
      runs: [
        {
          tool: { driver: { name: "ax-lint", version: VERSION, informationUri: "https://github.com/prspktvs/ax-lint", rules } },
          results: sortFindings(fs).map((f) => ({
            ruleId: f.rule,
            level: f.level === "warn" ? "warning" : f.level === "info" ? "note" : "error",
            message: { text: `${f.tool ? f.tool + ": " : ""}${f.message} Evidence: ${f.evidence}. Fix: ${f.fix} See ${HEURISTICS[f.heuristic]?.url}` },
            locations: [{ physicalLocation: { artifactLocation: { uri: artifact } } }],
          })),
        },
      ],
    },
    null,
    2
  );
}
