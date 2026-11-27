import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { connect } from "../src/connect.js";
import { runProbes } from "../src/probes.js";
import { staticRules } from "../src/rules.js";
import type { Finding } from "../src/types.js";

const expected = JSON.parse(readFileSync(new URL("../../fixtures/expected.json", import.meta.url), "utf8"));
const key = (f: Finding) => `${f.rule}|${f.tool ?? null}`;
const keys = (fs: Finding[]) => [...new Set(fs.filter((f) => f.level !== "info").map(key))].sort();
const want = (pairs: [string, string | null][]) => [...new Set(pairs.map(([r, t]) => `${r}|${t}`))].sort();

for (const which of ["bad", "good"] as const) {
  test(`${which} fixture: static findings match the ground truth exactly`, async () => {
    const s = await connect({ command: process.execPath, args: [`dist/fixtures/${which}.js`] });
    try {
      assert.deepEqual(keys(staticRules(s.snapshot)), want(expected[which].static));
    } finally {
      await s.close();
    }
  });

  test(`${which} fixture: probe findings match the ground truth exactly`, async () => {
    const s = await connect({ command: process.execPath, args: [`dist/fixtures/${which}.js`] });
    try {
      const allow = which === "bad" ? new Set(s.snapshot.tools.map((t) => t.name)) : undefined; // bad declares nothing read-only
      assert.deepEqual(keys(await runProbes(s.snapshot.tools, s.call, allow)), want(expected[which].probe));
    } finally {
      await s.close();
    }
  });
}
