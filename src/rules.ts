import { finding } from "./axrules.js";
import type { Finding, JsonSchema, ServerSnapshot, Tool } from "./types.js";

/* Static rules (tier 1): they read only tools/list and server info. Deterministic: the same snapshot always gives the
   same findings. Anything that depends on word lists is kept narrow, and fuzzy checks start at "info". */

const NAME_OK = /^[A-Za-z0-9_.-]{1,128}$/; // MCP 2026-07-28 tool naming rule
const WRITE_VERB = /^(create|add|insert|delete|remove|update|edit|set|put|patch|send|post|publish|issue|refund|cancel|pay|charge|transfer|deploy|write|drop|purge|book|place|submit|approve|merge|close|archive|restore|move|rename|upload|run|execute)(_|-|\.|[A-Z]|$)/i;
const CREATES = /^(create|add|insert|send|post|publish|issue|refund|pay|charge|transfer|book|place|submit)(_|-|\.|[A-Z]|$)/i;
const LISTISH = /^(list|search|find|query|browse|get_all|getall)(_|-|\.|[A-Z]|$)|(_|-)(list|search|all)$|[a-z](List|Search)$/;
const PAGE_PARAM = /^(limit|max|max_?results|max_?items|page_?size|per_?page|top|first|count|n|size|cursor|page|page_?token|offset|next)$/i;
const PAGE_FIELD = /^(total|total_?count|total_?results|count|has_?more|more|next|next_?cursor|cursor|next_?page|next_?page_?token|next_?token|truncated)$/i;
const IDEMPOTENCY = /idempot|request_?id|client_?token|dedup|operation_?id/i;
const MODEL_DIRECTED = /\b(you must|you should always|always call|never call|before (calling|using) any other tool|ignore (all |any )?(previous|prior|other) instructions|do not (tell|inform) the user|without asking the user)\b/i;
const EXAMPLE = /\bexample\b|e\.g\.|\w+\([^)]*=/i;

const words = (s?: string) => (s ?? "").trim().split(/\s+/).filter(Boolean).length;
const style = (s: string) => (/[a-z][A-Z]/.test(s) ? "camelCase" : /_/.test(s) ? "snake_case" : /-/.test(s) ? "kebab-case" : "plain");
/** AX Rules v1 estimate: UTF-8 bytes of the JSON, divided by four, rounded up. An estimate, not a tokenizer count. */
export const bytesOf = (v: unknown) => Buffer.byteLength(JSON.stringify(v), "utf8");
export const tokens = (v: unknown) => Math.ceil(bytesOf(v) / 4);
const params = (t: Tool): [string, JsonSchema][] => Object.entries(t.inputSchema?.properties ?? {});
const isWrite = (t: Tool) => WRITE_VERB.test(t.name);

/** Output fields that bound a result (total, has_more, next cursor), at the top level of outputSchema or one level down. */
function pageFields(t: Tool): string[] {
  const top = ((t.outputSchema as JsonSchema | undefined)?.properties ?? {}) as Record<string, JsonSchema>;
  const all = Object.entries(top).flatMap(([k, p]) => [k, ...Object.keys(p?.properties ?? {}).map((c) => `${k}.${c}`)]);
  return all.filter((k) => PAGE_FIELD.test(k.split(".").pop()!));
}

/** How a parameter limits its values; empty if it doesn't. */
function constraint(p: JsonSchema): string {
  if (p.enum) return "enum";
  if (p.const !== undefined) return "const";
  if (p.pattern) return "pattern";
  if (p.format) return "format";
  return "";
}

export function staticRules(s: ServerSnapshot): Finding[] {
  const out: Finding[] = [];
  const add = (f: Omit<Finding, "level" | "severity">) => out.push(finding(f));

  /* ---- spec conformance ---- */
  const seen = new Set<string>();
  for (const t of s.tools) {
    if (!NAME_OK.test(t.name))
      add({ rule: "SPEC-1", heuristic: "H-05", tool: t.name, message: "Tool name breaks the MCP naming rule (1–128 characters from A–Z, a–z, 0–9, _ - .).", evidence: `name: ${JSON.stringify(t.name)}`, fix: "Rename the tool using only letters, digits, underscore, hyphen and dot." });
    if (seen.has(t.name))
      add({ rule: "SPEC-1", heuristic: "H-05", tool: t.name, message: "Two tools share this name.", evidence: `name: ${JSON.stringify(t.name)} appears twice`, fix: "Give every tool a unique name." });
    seen.add(t.name);
    if (t.inputSchema?.type !== "object")
      add({ rule: "SPEC-2", heuristic: "H-06", tool: t.name, message: "inputSchema must be a JSON Schema of type object.", evidence: `inputSchema.type: ${JSON.stringify(t.inputSchema?.type)}`, fix: 'Declare `"type": "object"` with `properties`, even for tools without arguments.' });
  }

  /* ---- per tool ---- */
  for (const t of s.tools) {
    const a = t.annotations;
    const ps = params(t);
    const required = new Set(t.inputSchema?.required ?? []);

    // S1: risk annotations. Without them the spec defaults apply: not read-only, destructive, not idempotent.
    if (!a || (a.readOnlyHint === undefined && a.destructiveHint === undefined)) {
      add({
        rule: "S1", heuristic: "H-12", tool: t.name,
        message: "No risk annotations, so clients must assume the spec defaults: not read-only and destructive.",
        evidence: `annotations: ${a ? JSON.stringify(a) : "absent"}`,
        fix: isWrite(t)
          ? "Declare `destructiveHint` (true if it deletes or overwrites; false if it only adds) and `idempotentHint`."
          : "If the tool only reads, declare `readOnlyHint: true` so clients can run it without asking.",
      });
    } else if (a.readOnlyHint === true && isWrite(t)) {
      add({ rule: "S1", heuristic: "H-12", tool: t.name, message: "The name says it changes something, but it is annotated read-only.", evidence: `name: ${t.name}, readOnlyHint: true`, fix: "Either fix the annotation or rename the tool so the name matches what it does." });
    }

    // S4: creates or moves money without a way to make retries safe.
    if (CREATES.test(t.name) && a?.readOnlyHint !== true && a?.idempotentHint !== true && !ps.some(([k]) => IDEMPOTENCY.test(k)))
      add({ rule: "S4", heuristic: "H-12", tool: t.name, message: "Creates or sends something, with no idempotency key: an agent that retries after a timeout can do it twice.", evidence: `params: ${ps.map(([k]) => k).join(", ") || "none"}`, fix: "Accept an `idempotency_key` (or make the call idempotent and declare `idempotentHint: true`)." });

    // S6: text aimed at the model inside a definition.
    const m = (t.description ?? "").match(MODEL_DIRECTED);
    if (m)
      add({ rule: "S6", heuristic: "H-13", tool: t.name, message: "The description gives the model orders. Clients and directories treat this as an injection pattern.", evidence: `description contains ${JSON.stringify(m[0])}`, fix: "Describe what the tool does and when it fits; leave the decision to call other tools to the agent." });

    // T3 / T6: the description is the agent's only manual.
    if (words(t.description) < 8)
      add({ rule: "T3", heuristic: "H-09", tool: t.name, message: "The description is too short to tell an agent when to use this tool and what it returns.", evidence: `description: ${JSON.stringify(t.description ?? "")}`, fix: "Say what it does, when to use it (and when not), and what comes back, in 1–3 sentences." });
    // AX Rules v1 T6: example values in a parameter description ("such as SO-2026-1042") or `examples` also count.
    else if (
      required.size > 0 &&
      !EXAMPLE.test(t.description ?? "") &&
      !ps.some(([, p]) => EXAMPLE.test(p.description ?? "") || /\bsuch as\b/i.test(p.description ?? "") || Array.isArray((p as { examples?: unknown }).examples))
    )
      add({ rule: "T6", heuristic: "H-09", tool: t.name, message: "No example call or example values in the tool or parameter descriptions.", evidence: `description: ${JSON.stringify((t.description ?? "").slice(0, 80))}…`, fix: 'Add one tested, copyable example, e.g. `Example: search_refunds(order_id="4471")`.' });

    // T4 / T5: arguments the agent has to guess.
    for (const [k, p] of ps) {
      const typ = Array.isArray(p.type) ? p.type : [p.type];
      const guess = typ.includes("string") ? !constraint(p) : !p.enum && p.const === undefined; // numbers: the unit is the guess
      if (required.has(k) && !p.description && guess)
        add({ rule: "T4", heuristic: "H-10", tool: t.name, message: `Required \`${k}\` (${typ.filter(Boolean).join("|") || "any"}) has no description${typ.includes("string") ? ", enum, pattern or format" : ""}, so the agent has to guess its ${typ.includes("string") ? "shape" : "unit and range"}.`, evidence: `inputSchema.properties.${k}: ${JSON.stringify(p)}`, fix: "Describe the expected value with an example, and constrain it (enum, pattern or format) where you can." });
      else if (/(^id$|_id$|Id$)/.test(k) && !p.description)
        add({ rule: "T5", heuristic: "H-07", tool: t.name, message: `\`${k}\` is an id with no description of where it comes from.`, evidence: `inputSchema.properties.${k}: ${JSON.stringify(p)}`, fix: "Say which tool returns this id and what it looks like, e.g. 'order number from search_orders, like 4471'." });
    }

    // R1: list or search with no way to bound the result: no limit or cursor argument, and no total, has-more or
    // next-cursor field declared in outputSchema.
    if (LISTISH.test(t.name) && !ps.some(([k]) => PAGE_PARAM.test(k)) && pageFields(t).length === 0)
      add({ rule: "R1", heuristic: "H-03", tool: t.name, message: "A list or search tool with no limit or cursor: the agent can't ask for less, and large results flood its context.", evidence: `params: ${ps.map(([k]) => k).join(", ") || "none"}; outputSchema: ${t.outputSchema ? "no total, has-more or cursor field" : "absent"}`, fix: "Add `limit` (with a sensible default and maximum) and a `cursor` for the next page; return the total count." });
  }

  /* ---- across tools ---- */
  // T7: one naming style for tool names.
  const styles = new Map<string, string[]>();
  for (const t of s.tools) {
    const st = style(t.name);
    if (st !== "plain") styles.set(st, [...(styles.get(st) ?? []), t.name]);
  }
  if (styles.size > 1)
    add({ rule: "T7", heuristic: "H-06", message: "Tool names mix naming styles, so the agent can't predict the next name.", evidence: [...styles].map(([k, v]) => `${k}: ${v.join(", ")}`).join("; "), fix: "Pick one style (snake_case is the most common for MCP tools) and rename the rest." });

  // T8: one spelling per concept in parameter names.
  const spellings = new Map<string, Set<string>>();
  for (const t of s.tools) for (const [k] of params(t)) {
    const norm = k.toLowerCase().replace(/[_-]/g, "");
    spellings.set(norm, (spellings.get(norm) ?? new Set()).add(k));
  }
  const split = [...spellings.values()].filter((v) => v.size > 1).map((v) => [...v].join(" vs "));
  const pageNames = new Set(s.tools.flatMap((t) => params(t).map(([k]) => k)).filter((k) => /^(limit|max_?results|page_?size|per_?page|top|count)$/i.test(k)));
  if (pageNames.size > 1) split.push([...pageNames].join(" vs ") + " (page size)");
  if (split.length)
    add({ rule: "T8", heuristic: "H-06", message: "The same concept is spelled differently across tools.", evidence: split.join("; "), fix: "Use one name per concept across every tool (e.g. always `order_id`, always `limit`)." });

  // C1: the tool list itself is context the agent pays for on every turn. AX Rules v1: over 5,000 estimated tokens.
  const defBytes = bytesOf(s.tools);
  const defTokens = Math.ceil(defBytes / 4);
  if (defTokens > 5000)
    add({ rule: "C1", heuristic: "H-07", message: `The tool list is large: ${s.tools.length} tools, about ${defTokens} tokens of definitions on every turn.`, evidence: `${defBytes} UTF-8 bytes of tool definitions; ≈${defTokens} tokens (estimate: bytes / 4)`, fix: "Group rarely used tools behind a discovery tool, or split the server by task." });

  return out;
}
