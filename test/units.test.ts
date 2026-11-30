import { test } from "node:test";
import assert from "node:assert/strict";
import { bareEmpty, runProbes, steers } from "../src/probes.js";
import { summarize } from "../src/report.js";
import { finding, LEVELS, RULES } from "../src/axrules.js";
import { applyIgnores } from "../src/config.js";
import { bytesOf, staticRules, tokens } from "../src/rules.js";
import type { Skip, Tool } from "../src/types.js";

test("steers: errors that name the fix pass; bare or vague ones don't", () => {
  // The real not-found error from spektiv.io/mcp/field-guide (ax_get), which an earlier version wrongly flagged.
  assert.ok(steers('{"status":"not_found","scope":{"id":"zzq","accepts":"a slug like token-hygiene, or a handle like H-03 or L-27"},"data":{"closest":[{"id":"L-55"}]},"next":["ax_get(id=\\"L-55\\")"]}'));
  assert.ok(steers("Unknown status 'opened'. Valid values: open, closed, pending."));
  assert.ok(steers('No order "zzq". Order numbers are 4 digits, e.g. "4471". Use search_orders(query="...").'));
  assert.ok(!steers("Error"));
  assert.ok(!steers("Internal server error"));
  assert.ok(!steers("Request failed with status code 400"));
});

test("bareEmpty: only responses that carry no information", () => {
  for (const t of ["", "[]", "{}", "null", '{"items":[]}', '{"results":[],"next":null}']) assert.ok(bareEmpty(t), t);
  for (const t of ['{"matches":0,"scope":{"since":"2026-10-28"}}', '{"items":[],"total":0}', "No refunds for order 4471 in the last 30 days."]) assert.ok(!bareEmpty(t), t);
});

test("rule links use the rulebook page's heading anchors", () => {
  assert.equal(RULES.T4.url, "https://spektiv.io/tools/rules#t4-underdocumented-required-input-high-static");
  assert.equal(RULES["SPEC-3"].url, "https://spektiv.io/tools/rules#spec-3-validation-failure-returned-as-a-protocol-error-low-probe");
  assert.equal(RULES.R1.url, "https://spektiv.io/tools/rules#r1-unbounded-list-or-search-high-static-probe");
  assert.equal(RULES.T8.url, "https://spektiv.io/tools/rules#t8-one-concept-several-spellings-medium-static");
});

test("every rule ax-lint checks is in the rulebook, with the index's level and severity", () => {
  const want: Record<string, [string, string]> = {
    "SPEC-1": ["error", "High"], "SPEC-2": ["error", "High"], "SPEC-3": ["info", "Low"],
    T3: ["warn", "Medium"], T4: ["warn", "High"], T5: ["info", "Medium"], T6: ["info", "Low"], T7: ["warn", "Medium"], T8: ["warn", "Medium"],
    C1: ["warn", "Medium"], R1: ["warn", "High"], R2: ["warn", "Medium"], E1: ["warn", "High"], E3: ["warn", "Medium"],
    S1: ["warn", "Medium"], S4: ["warn", "Medium"], S6: ["warn", "High"],
  };
  assert.deepEqual(Object.keys(LEVELS).sort(), Object.keys(want).sort());
  for (const [id, [level, severity]] of Object.entries(want)) {
    const f = finding({ rule: id, heuristic: "H-01", message: "", evidence: "", fix: "" });
    assert.equal(f.level, level, id);
    assert.equal(f.severity, severity, id);
  }
  assert.throws(() => finding({ rule: "H09-1", heuristic: "H-09", message: "", evidence: "", fix: "" }));
});

test("--config ignores accept ax-lint 0.1 ids as aliases", () => {
  const fs = ["T6", "T7", "T8", "SPEC-3", "E3", "R1"].map((rule) => finding({ rule, heuristic: "H-01", tool: "x", message: "", evidence: "", fix: "" }));
  const kept = applyIgnores(fs, { "H09-1": "r", "H06-1": "r", "H06-2": { tools: ["x"], reason: "r" }, "SPEC-4": "r", E2: "r" });
  assert.deepEqual(kept.map((f) => f.rule), ["R1"]);
  // A new-id entry wins over the old alias.
  assert.deepEqual(applyIgnores(fs, { "H09-1": "r", T6: { tools: ["other"], reason: "r" } }).map((f) => f.rule), fs.map((f) => f.rule));
});

const tool = (name: string, description: string): Tool => ({ name, description, inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } });

test("C1: warns above 5,000 estimated tokens (UTF-8 bytes / 4), whatever the tool count", () => {
  const few = [tool("big", "x".repeat(20_100))];
  const c1 = staticRules({ tools: few }).find((f) => f.rule === "C1");
  assert.ok(c1);
  assert.equal(c1.level, "warn");
  assert.match(c1.evidence, new RegExp(`^${bytesOf(few)} UTF-8 bytes of tool definitions; ≈${Math.ceil(bytesOf(few) / 4)} tokens \\(estimate`));
  const many = Array.from({ length: 60 }, (_, i) => tool(`t${i}`, "Lists things for the user with a short description."));
  assert.ok(tokens(many) <= 5000);
  assert.ok(!staticRules({ tools: many }).some((f) => f.rule === "C1"));
  assert.equal(tokens("é"), 1); // 4 UTF-8 bytes of JSON ("é" quoted), not 3 UTF-16 units
  assert.equal(bytesOf("é"), 4);
});

const f = (rule: string) => finding({ rule, heuristic: "H-01", message: "", evidence: "", fix: "" });

test("summary: the label follows the most severe finding's severity, not its level", () => {
  assert.equal(summarize([f("T6"), f("SPEC-3")], [], true).label, "Polish"); // both Low
  assert.equal(summarize([f("T5")], [], true).label, "Fix soon"); // info level, Medium severity
  assert.equal(summarize([f("T6"), f("T4")], [], true).label, "Fix before production");
  assert.equal(summarize([], [], true).label, "No findings in scope");
});

test("summary: coverage is incomplete when probes are off or a probe was skipped; rules ax-lint never checks don't count", () => {
  assert.deepEqual(summarize([], [], true), { label: "No findings in scope", coverage: "complete", skipped: [] });
  const off = summarize([], [], false);
  assert.equal(off.coverage, "incomplete");
  assert.deepEqual(off.skipped[0].rules, ["E1", "E3", "SPEC-3", "R2"]);
  assert.equal(summarize([], [{ rules: ["E3"], tool: "x", reason: "r" }], true).coverage, "incomplete");
});

test("R1: an outputSchema with a total, has-more or cursor field counts as bounded", () => {
  const list = (outputSchema?: Record<string, unknown>): Tool => ({ name: "list_orders", description: "Lists orders for the signed-in customer, newest first.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true }, ...(outputSchema ? { outputSchema } : {}) });
  const r1 = (t: Tool) => staticRules({ tools: [t] }).some((x) => x.rule === "R1");
  assert.ok(r1(list()));
  assert.ok(r1(list({ type: "object", properties: { items: { type: "array" } } })));
  assert.ok(!r1(list({ type: "object", properties: { items: { type: "array" }, has_more: { type: "boolean" } } })));
  assert.ok(!r1(list({ type: "object", properties: { items: { type: "array" }, total: { type: "integer" } } })));
  assert.ok(!r1(list({ type: "object", properties: { items: { type: "array" }, page: { type: "object", properties: { nextCursor: { type: "string" } } } } })));
});

test("probes report what they skipped: tools outside the allow-list", async () => {
  const skipped: Skip[] = [];
  const tools = [tool("search_a", "Searches a."), { ...tool("delete_b", "Deletes b."), annotations: { destructiveHint: true } }];
  await runProbes(tools, async () => ({ content: [{ type: "text", text: "ok" }] }), undefined, skipped);
  assert.deepEqual(skipped.map((k) => k.tool), ["delete_b"]);
});
