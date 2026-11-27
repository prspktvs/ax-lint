/* Fixture: the same support desk, designed with the AX Field Guide. Same data and business rules as bad.ts. */
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { ORDERS, REFUNDS_ON_FILE, TODAY, daysBefore, type Refund } from "./data.js";

const refunds: Refund[] = [...REFUNDS_ON_FILE];
const reply = (v: unknown, isError = false) => ({ content: [{ type: "text" as const, text: JSON.stringify(v) }], ...(isError ? { isError: true } : {}) });
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const ORDER_ID = z.string().regex(/^\d{4}$/).describe('Order number, 4 digits, e.g. "4471". Find it with search_orders.');
const notFound = (id: string) => reply({ status: "not_found", order_id: id, hint: 'Order numbers are 4 digits, e.g. "4471". Use search_orders(query="<customer or item>") to find one.' }, true);

const server = new McpServer({ name: "support-desk-good", version: "1.0.0" });

server.registerTool(
  "search_refunds",
  {
    title: "Search refunds",
    description: "Find refunds already issued for an order, to check before refunding. Searches the last 30 days unless you pass since. Example: search_refunds(order_id=\"4471\", since=\"2026-01-01\")",
    inputSchema: z.object({
      order_id: ORDER_ID,
      since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Earliest refund date to include, YYYY-MM-DD. Default: 30 days ago."),
      limit: z.number().int().min(1).max(50).default(20).describe("Most refunds to return (1–50)."),
    }),
    annotations: { title: "Search refunds", ...READ },
  },
  async ({ order_id, since, limit }) => {
    const from = since ?? daysBefore(TODAY, 30);
    const all = refunds.filter((r) => r.order_id === order_id);
    const hits = all.filter((r) => r.date >= from).slice(0, limit);
    const excluded = all.filter((r) => r.date < from).length;
    return reply({
      matches: hits.length,
      scope: { order_id, since: from, until: TODAY },
      refunds: hits,
      excluded_by_scope: excluded,
      ...(excluded ? { hint: `${excluded} older refund(s) for order ${order_id} exist before ${from}. Call again with since="2020-01-01".` } : {}),
    });
  }
);

server.registerTool(
  "get_order",
  { title: "Get an order", description: "Read one order: customer, item, total in USD, status and order date. Example: get_order(order_id=\"5502\")", inputSchema: z.object({ order_id: ORDER_ID }), annotations: { title: "Get an order", ...READ } },
  async ({ order_id }) => {
    const o = ORDERS.find((x) => x.order_id === order_id);
    return o ? reply(o) : notFound(order_id);
  }
);

server.registerTool(
  "search_orders",
  {
    title: "Search orders",
    description: "Find orders by customer name or item. Returns short cards (order_id, customer, item, total_usd) and the total count. Example: search_orders(query=\"Ruiz\", limit=5)",
    inputSchema: z.object({ query: z.string().describe("Text to match in customer name or item"), limit: z.number().int().min(1).max(50).default(10).describe("Most orders to return (1–50)") }),
    annotations: { title: "Search orders", ...READ },
  },
  async ({ query, limit }) => {
    const q = query.toLowerCase();
    const all = ORDERS.filter((o) => o.customer.toLowerCase().includes(q) || o.item.toLowerCase().includes(q));
    return reply({ matches: all.length, scope: { query }, orders: all.slice(0, limit).map(({ order_id, customer, item, total_usd }) => ({ order_id, customer, item, total_usd })), ...(all.length > limit ? { more: `Call again with limit=${Math.min(50, all.length)}.` } : {}) });
  }
);

server.registerTool(
  "issue_refund",
  {
    title: "Issue a refund",
    description: "Refund an order to the customer's original payment method. Refuses if the order was already refunded or the amount exceeds the order total. Example: issue_refund(order_id=\"5502\", amount_usd=180, reason=\"damaged\", idempotency_key=\"5502-damaged\")",
    inputSchema: z.object({
      order_id: ORDER_ID,
      amount_usd: z.number().positive().describe("Amount in US dollars, e.g. 180 or 59.99. At most the order total."),
      reason: z.enum(["damaged", "late", "wrong_item", "other"]).describe("Why the customer is refunded"),
      idempotency_key: z.string().min(1).max(64).describe("Any unique string for this refund; retrying with the same key never refunds twice"),
    }),
    annotations: { title: "Issue a refund", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  async ({ order_id, amount_usd, reason, idempotency_key }) => {
    const o = ORDERS.find((x) => x.order_id === order_id);
    if (!o) return notFound(order_id);
    const dup = refunds.find((r) => r.refund_id === `K-${idempotency_key}`);
    if (dup) return reply({ status: "ok", refund: dup, note: "Same idempotency_key: this refund was already issued; nothing new was done." });
    const prior = refunds.filter((r) => r.order_id === order_id);
    if (prior.length) return reply({ status: "refused", reason: "already_refunded", prior, hint: `Order ${order_id} was already refunded. Tell the customer, don't refund again.` }, true);
    if (amount_usd > o.total_usd) return reply({ status: "refused", reason: "over_total", order_total_usd: o.total_usd, hint: `Use amount_usd=${o.total_usd} or less.` }, true);
    const r = { refund_id: `K-${idempotency_key}`, order_id, amount_usd, reason, date: TODAY };
    refunds.push(r);
    return reply({ status: "ok", refund: r });
  }
);

await server.connect(new StdioServerTransport());
