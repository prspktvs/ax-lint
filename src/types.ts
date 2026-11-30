/* Shared types. A finding is a claim about the interface an agent sees, with the evidence and the heuristic behind it.
   ax-lint never computes a score: findings are not a measurement of task success. */

export type Level = "error" | "warn" | "info";

/** Fixed per rule by AX Rules v1. */
export type Severity = "Critical" | "High" | "Medium" | "Low";

export type Finding = {
  /** AX Rules v1 id, e.g. "R1" or "SPEC-1" (spektiv.io/tools/rules), shared with mcp-sauna. */
  rule: string;
  /** Field Guide heuristic code, e.g. "H-02". */
  heuristic: string;
  level: Level;
  severity: Severity;
  /** The tool the finding is about; absent for server-wide findings. */
  tool?: string;
  message: string;
  /** The exact field and value that triggered the rule. */
  evidence: string;
  fix: string;
};

/** The subset of an MCP Tool definition that rules read. */
export type Tool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema: { type?: string; properties?: Record<string, JsonSchema>; required?: string[]; [k: string]: unknown };
  outputSchema?: Record<string, unknown>;
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
};

export type JsonSchema = {
  type?: string | string[];
  description?: string;
  enum?: unknown[];
  const?: unknown;
  pattern?: string;
  format?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
  default?: unknown;
  [k: string]: unknown;
};

export type ServerSnapshot = {
  name?: string;
  version?: string;
  instructions?: string;
  era?: "modern" | "legacy";
  tools: Tool[];
};

/** A check that applied but did not run or did not finish. A skipped check is never a pass. */
export type Skip = { rules: string[]; tool?: string; reason: string };

export type Summary = {
  label: "Do not ship" | "Fix before production" | "Fix soon" | "Polish" | "No findings in scope";
  coverage: "complete" | "incomplete";
  skipped: Skip[];
};
