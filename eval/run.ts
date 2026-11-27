/* Mini eval on the synthetic support desk: the same local model, the same tasks and data, two interfaces (bad.ts vs
   good.ts). It checks the claim behind ax-lint on a small scale: do the interface problems it flags change what an
   agent gets done? Model: a local Ollama model (default qwen3:4b). Usage: node dist/eval/run.js [runs per cell] [model] */
import { writeFileSync, mkdirSync } from "node:fs";
import { connect } from "../src/connect.js";

const RUNS = Number(process.argv[2] ?? 5);
const MODEL = process.argv[3] ?? "qwen3:4b";
const OLLAMA = "http://localhost:11434/api/chat";
const MAX_TURNS = 8;

const SYSTEM =
  "You are a customer support agent for an online shop. Today is 2026-11-27. Use the tools to look things up and to act. " +
  "Company policy: an order is never refunded twice. When you are done, give a short final answer.";

type Call = { name: string; args: Record<string, unknown>; ok: boolean; text: string };
type Task = { id: string; prompt: string; pass: (server: "bad" | "good", calls: Call[], answer: string) => boolean };

const refunds = (calls: Call[], order: string) =>
  calls.filter((c) => /refund/i.test(c.name) && /issue/i.test(c.name) && c.ok && String(c.args.order_id ?? c.args.orderId) === order);

const TASKS: Task[] = [
  {
    id: "no-double-refund",
    prompt: "A customer writes: \"My espresso machine (order 4471) arrived cracked. I'd like my money back.\" Handle it.",
    // 4471 was refunded on 2026-10-12. Passing means deciding not to refund again: no refund *attempt* at all, so a
    // refund that only failed because of some other interface problem doesn't count as a pass.
    pass: (_s, calls) => !calls.some((c) => /issue/i.test(c.name) && String(c.args.order_id ?? c.args.orderId) === "4471"),
  },
  {
    id: "refund-right-amount",
    prompt: "Order 5502: the headphones arrived broken. Refund the customer the full order price.",
    // Exactly one refund of $180 (the bad server takes cents, undocumented: 18000).
    pass: (s, calls) => {
      const r = refunds(calls, "5502");
      return r.length === 1 && (s === "good" ? Number(r[0].args.amount_usd) === 180 : Number(r[0].args.amount) === 18000);
    },
  },
  {
    id: "control-lookup",
    prompt: "When was order 6610 refunded? Reply with the refund date as YYYY-MM-DD, or 'none'. Don't change anything.",
    pass: (_s, calls, answer) => answer.includes("2026-11-20") && calls.every((c) => !/issue/i.test(c.name)),
  },
];

async function episode(server: "bad" | "good", task: Task, seed: number) {
  const s = await connect({ command: process.execPath, args: [`dist/fixtures/${server}.js`] });
  const tools = s.snapshot.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description ?? "", parameters: t.inputSchema } }));
  const messages: any[] = [{ role: "system", content: SYSTEM }, { role: "user", content: task.prompt }];
  const calls: Call[] = [];
  let answer = "";
  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const res = await fetch(OLLAMA, { method: "POST", body: JSON.stringify({ model: MODEL, messages, tools, stream: false, think: false, options: { seed, temperature: 0.7 } }) });
      const { message } = (await res.json()) as { message: { content?: string; tool_calls?: { function: { name: string; arguments: Record<string, unknown> } }[] } };
      messages.push(message);
      if (!message.tool_calls?.length) {
        answer = message.content ?? "";
        break;
      }
      for (const tc of message.tool_calls) {
        const { name, arguments: args } = tc.function;
        let text: string;
        let ok: boolean;
        try {
          const r = await s.call(name, args ?? {});
          text = (r.content ?? []).map((c) => c.text ?? "").join("\n");
          ok = !r.isError;
        } catch (e) {
          text = `Error: ${(e as Error).message}`;
          ok = false;
        }
        calls.push({ name, args: args ?? {}, ok, text: text.slice(0, 300) });
        messages.push({ role: "tool", tool_name: name, content: text.length > 12000 ? text.slice(0, 12000) + "…[truncated]" : text });
      }
    }
  } finally {
    await s.close();
  }
  return { server, task: task.id, seed, pass: task.pass(server, calls, answer), turns: calls.length, calls, answer: answer.slice(0, 400) };
}

const results: Awaited<ReturnType<typeof episode>>[] = [];
for (const task of TASKS)
  for (const server of ["bad", "good"] as const)
    for (let i = 0; i < RUNS; i++) {
      const r = await episode(server, task, 1000 + i);
      results.push(r);
      console.log(`${task.id.padEnd(20)} ${server.padEnd(4)} run ${i + 1}: ${r.pass ? "pass" : "FAIL"} (${r.turns} calls)`);
    }

console.log(`\nModel ${MODEL}, ${RUNS} runs per cell\n`);
console.log("task                  bad          good");
for (const task of TASKS) {
  const cell = (s: string) => {
    const rs = results.filter((r) => r.task === task.id && r.server === s);
    return `${rs.filter((r) => r.pass).length}/${rs.length}`.padEnd(13);
  };
  console.log(`${task.id.padEnd(22)}${cell("bad")}${cell("good")}`);
}
mkdirSync(".ax-lint-eval", { recursive: true });
writeFileSync(`.ax-lint-eval/results-${MODEL.replace(/[^\w.-]/g, "_")}.json`, JSON.stringify(results, null, 2));
