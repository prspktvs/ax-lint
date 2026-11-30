import { finding, PROBE_RULES } from "./axrules.js";
import type { Finding, JsonSchema, Skip, Tool } from "./types.js";

/* Probes (tier 2): real calls with crafted arguments. Opt-in (--probe), meant for servers you own.
   Only tools annotated readOnlyHint: true are ever called, unless the caller passes an explicit allow-list. */

export type CallResult = { isError?: boolean; content?: { type: string; text?: string }[]; structuredContent?: unknown };
export type Caller = (name: string, args: Record<string, unknown>) => Promise<CallResult>;

export const NO_MATCH = "zzq-ax-lint-no-match-7f3a";
const QUERYISH = /^(query|q|search|text|term|keyword|keywords|name|filter|order_?id|customer|email|title|id)$/i;
const SCOPE_WORDS = /scope|searched|filter|window|since|until|range|total|count|matches|excluded|hint|no (results|matches)|not found|0 results/i;
const STEERING = /expected|valid|must be|one of|allowed|accepts?\b|closest|suggest|instead|\btry\b|\buse |did you mean|example|format|e\.g\.|\b[a-z_][\w.-]*\([^)]*\)|"(hint|next|suggestions?|valid_values|allowed|closest)"\s*:/i;

/** True when an error message tells the agent what was wrong or what to do next. Exported for tests. */
export const steers = (text: string) => text.length >= 30 && STEERING.test(text);

const textOf = (r: CallResult) => (r.content ?? []).map((c) => c.text ?? "").join("\n");

/** True when a response carries no information beyond "nothing": [], {}, "", null, or objects of empty lists. */
export function bareEmpty(text: string): boolean {
  const t = text.trim();
  if (t === "" || t === "[]" || t === "{}" || t === "null") return true;
  try {
    const v = JSON.parse(t);
    if (Array.isArray(v)) return v.length === 0;
    if (v && typeof v === "object") {
      const vals = Object.values(v);
      return vals.length > 0 && vals.every((x) => x === null || (Array.isArray(x) && x.length === 0));
    }
  } catch {
    /* prose */
  }
  return false;
}

/** A plausible value for a parameter, from its schema. Undefined when there's no safe guess. */
function sample(p: JsonSchema): unknown {
  if (p.enum?.length) return p.enum[0];
  if (p.default !== undefined) return p.default;
  const ty = Array.isArray(p.type) ? p.type[0] : p.type;
  if (ty === "integer" || ty === "number") return typeof p.minimum === "number" && p.minimum > 0 && p.minimum < 1e6 ? p.minimum : 1;
  if (ty === "boolean") return false;
  return undefined;
}

/** Runs the probes. Checks that apply but can't run are pushed to `skipped` (when given), so the report can say so. */
export async function runProbes(tools: Tool[], call: Caller, allow?: Set<string>, skipped: Skip[] = []): Promise<Finding[]> {
  const out: Finding[] = [];
  const callable = tools.filter((t) => (allow ? allow.has(t.name) : t.annotations?.readOnlyHint === true));
  for (const t of tools)
    if (!callable.includes(t))
      skipped.push({ rules: [...PROBE_RULES], tool: t.name, reason: allow ? "not in --probe-tools" : "not annotated readOnlyHint: true and not in --probe-tools" });

  for (const t of callable) {
    const props = Object.entries(t.inputSchema?.properties ?? {});
    const required = new Set(t.inputSchema?.required ?? []);

    /* E3 / H-02: a query that can't match. A good answer says what was searched. */
    const q = props.find(([k, p]) => QUERYISH.test(k) && (p.type === "string" || p.type === undefined));
    if (q) {
      const args: Record<string, unknown> = { [q[0]]: NO_MATCH };
      let ok = true;
      for (const [k, p] of props) {
        if (k === q[0] || !required.has(k)) continue;
        const v = sample(p);
        if (v === undefined) ok = false;
        else args[k] = v;
      }
      if (ok) {
        try {
          const r = await call(t.name, args);
          const text = textOf(r);
          if (!r.isError && bareEmpty(text) && !text.includes(NO_MATCH) && !SCOPE_WORDS.test(text))
            out.push(finding({ rule: "E3", heuristic: "H-02", tool: t.name, message: "An empty result says nothing about what was searched, so the agent can't tell 'none exist' from 'wrong scope' or 'search failed'.", evidence: `${t.name}(${JSON.stringify(args)}) → ${JSON.stringify(text.slice(0, 80))}`, fix: "Return the match count, the scope and filters applied (including defaults like date windows), and where else to look." }));
        } catch {
          /* a protocol error on a valid-looking call is not this rule's concern, but the check didn't finish */
          skipped.push({ rules: ["E3"], tool: t.name, reason: "the no-match call failed with a protocol error" });
        }
      } else skipped.push({ rules: ["E3"], tool: t.name, reason: "couldn't build safe values for the other required arguments" });
    }

    /* E1 / H-11: an invalid argument. A good error names the valid values or the next call. */
    const en = props.find(([, p]) => p.enum && p.enum.length > 0);
    const bad: Record<string, unknown> = en ? { [en[0]]: "zzq-not-a-valid-value" } : {};
    for (const [k, p] of props) if (required.has(k) && !(k in bad)) bad[k] = sample(p) ?? NO_MATCH;
    if (en || required.size > 0) {
      if (!en) delete bad[[...required][0]]; // no enum to break: leave out a required argument instead
      try {
        const r = await call(t.name, bad);
        const text = textOf(r);
        if (r.isError && !steers(text))
          out.push(finding({ rule: "E1", heuristic: "H-11", tool: t.name, message: "The error doesn't say what was wrong or what a valid call looks like, so the agent retries blindly.", evidence: `${t.name}(${JSON.stringify(bad)}) → ${JSON.stringify(text.slice(0, 120))}`, fix: "Name the bad argument, the valid values (or format), and the corrected call." }));
      } catch (e) {
        out.push(finding({ rule: "SPEC-3", heuristic: "H-11", tool: t.name, message: "Invalid arguments came back as a protocol error. MCP 2026-07-28 treats input validation failures as tool errors (isError), which the model can see and act on.", evidence: `${t.name}(${JSON.stringify(bad)}) threw: ${String((e as Error).message).slice(0, 120)}`, fix: "Return validation failures as a tool result with `isError: true` and a steering message." }));
      }
    }

    /* E1 / H-11, second form: schema-valid arguments naming an id that doesn't exist. This reaches the server's own
       error path, which the SDK's validation messages can't stand in for. */
    const idKey = props.find(([k]) => required.has(k) && /(^id$|_id$|Id$)/.test(k));
    if (idKey) {
      const args: Record<string, unknown> = {};
      let ok = true;
      for (const [k, p] of props) {
        if (!required.has(k)) continue;
        const ty = Array.isArray(p.type) ? p.type[0] : p.type;
        const v = k === idKey[0] ? NO_MATCH : sample(p) ?? (ty === "string" && !p.pattern && !p.format ? NO_MATCH : undefined);
        if (v === undefined) ok = false;
        else args[k] = v;
      }
      if (ok && !out.some((f) => f.rule === "E1" && f.tool === t.name)) {
        try {
          const r = await call(t.name, args);
          const text = textOf(r);
          if (r.isError && !steers(text))
            out.push(finding({ rule: "E1", heuristic: "H-11", tool: t.name, message: "An unknown id gets an error that doesn't say what was wrong or how to find a valid id.", evidence: `${t.name}(${JSON.stringify(args)}) → ${JSON.stringify(text.slice(0, 120))}`, fix: "Say the id wasn't found, what valid ids look like, and which tool lists them." }));
        } catch {
          /* protocol errors are reported by the invalid-argument probe */
        }
      }
    }

    /* R2 / H-03: response size on a default call (tools with no required arguments). */
    if (required.size === 0) {
      try {
        const r = await call(t.name, {});
        const text = textOf(r);
        const bytes = Buffer.byteLength(text, "utf8");
        const tok = Math.ceil(bytes / 4);
        if (!r.isError && tok > 5000)
          out.push(finding({ rule: "R2", heuristic: "H-03", tool: t.name, message: `A default call returns about ${tok} tokens. Every one of them stays in the agent's context.`, evidence: `${t.name}({}) → ${bytes} UTF-8 bytes; ≈${tok} tokens (estimate: bytes / 4)`, fix: "Return a summary or the first page by default, with a handle or cursor to get more." }));
      } catch {
        skipped.push({ rules: ["R2"], tool: t.name, reason: "the default call failed with a protocol error" });
      }
    }
  }
  return out;
}
