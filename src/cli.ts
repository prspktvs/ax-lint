#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { connect, type Target } from "./connect.js";
import { runProbes } from "./probes.js";
import { json, sarif, text } from "./report.js";
import { staticRules } from "./rules.js";
import type { Finding, Level } from "./types.js";

const HELP = `ax-lint: check an MCP server's tools against the AX Field Guide (spektiv.io/field-guide)

Usage:
  ax-lint <url>                  Streamable HTTP server
  ax-lint [options] -- <command> [args...]   stdio server

Options:
  --probe              Also call read-only tools with crafted arguments (only on servers you own)
  --probe-tools a,b    Probe exactly these tools (allows tools that aren't annotated read-only)
  --format text|json|sarif   Output format (default text)
  --fail-on error|warn|info|never   Exit 1 if a finding at this level or worse exists (default error)
  --config <file>      JSON: { "ignore": { "RULE": "reason" | { "tools": [...], "reason": "..." } } }
`;

function parse(argv: string[]) {
  const dd = argv.indexOf("--");
  const opts = dd >= 0 ? argv.slice(0, dd) : argv;
  const cmd = dd >= 0 ? argv.slice(dd + 1) : [];
  const get = (k: string) => {
    const i = opts.indexOf(k);
    return i >= 0 ? opts[i + 1] : undefined;
  };
  const url = opts.find((a) => /^https?:\/\//.test(a));
  return {
    target: (url ? { url } : cmd.length ? { command: cmd[0], args: cmd.slice(1) } : undefined) as Target | undefined,
    probe: opts.includes("--probe") || opts.includes("--probe-tools"),
    probeTools: get("--probe-tools")?.split(",").map((s) => s.trim()).filter(Boolean),
    format: (get("--format") ?? "text") as "text" | "json" | "sarif",
    failOn: (get("--fail-on") ?? "error") as Level | "never",
    config: get("--config"),
    help: opts.includes("--help") || opts.includes("-h"),
  };
}

type Ignore = Record<string, string | { tools?: string[]; reason: string }>;
function applyIgnores(fs: Finding[], ignore: Ignore = {}): Finding[] {
  return fs.filter((f) => {
    const rule = ignore[f.rule];
    if (!rule) return true;
    if (typeof rule === "string" || !rule.tools) return false;
    return !(f.tool && rule.tools.includes(f.tool));
  });
}

async function main() {
  const o = parse(process.argv.slice(2));
  if (o.help || !o.target) {
    console.log(HELP);
    process.exit(o.help ? 0 : 2);
  }
  const session = await connect(o.target);
  try {
    let findings = staticRules(session.snapshot);
    if (o.probe) findings.push(...(await runProbes(session.snapshot.tools, session.call, o.probeTools ? new Set(o.probeTools) : undefined)));
    if (o.config) findings = applyIgnores(findings, JSON.parse(readFileSync(o.config, "utf8")).ignore);
    const out = o.format === "json" ? json(session.snapshot, findings) : o.format === "sarif" ? sarif(session.snapshot, findings, o.config) : text(session.snapshot, findings, o.probe);
    console.log(out);
    const rank = { error: 0, warn: 1, info: 2 } as const;
    const failed = o.failOn !== "never" && findings.some((f) => rank[f.level] <= rank[o.failOn as Level]);
    process.exitCode = failed ? 1 : 0;
  } finally {
    await session.close();
  }
}

main().catch((e) => {
  console.error(`ax-lint: ${(e as Error).message}`);
  process.exit(2);
});
