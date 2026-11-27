import { test } from "node:test";
import assert from "node:assert/strict";
import { bareEmpty, steers } from "../src/probes.js";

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
