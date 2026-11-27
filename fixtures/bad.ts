/* Fixture: a support-desk MCP server with planted AX problems. Each problem is listed in fixtures/expected.json,
   which is the ground truth for ax-lint's tests. The data and the business logic match good.ts; only the interface differs. */
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { ORDERS, REFUNDS_ON_FILE, TODAY, daysBefore, type Refund } from "./data.js";

const refunds: Refund[] = [...REFUNDS_ON_FILE];
const text = (t: string, isError = false) => ({ content: [{ type: "text" as const, text: t }], ...(isError ? { isError: true } : {}) });

const server = new McpServer({ name: "support-desk-bad", version: "1.0.0" });

// Planted: camelCase name among snake_case (H06-1), orderId vs order_id (H06-2), no annotations (S1), short description (T3),
// undocumented required string (T4), "search" with no limit (R1), and a silent 30-day window that returns a bare [] (E2).
server.registerTool("searchRefunds", { description: "Search refunds.", inputSchema: z.object({ orderId: z.string() }) }, async ({ orderId }) => {
  const since = daysBefore(TODAY, 30);
  return text(JSON.stringify(refunds.filter((r) => r.order_id === orderId && r.date >= since)));
});

server.registerTool("get_order", { description: "Gets an order.", inputSchema: z.object({ order_id: z.string() }) }, async ({ order_id }) => {
  const o = ORDERS.find((x) => x.order_id === order_id);
  return o ? text(JSON.stringify(o)) : text("Error", true);
});

// Planted: list with no limit (R1) that dumps every order with internal fields (R2), no annotations (S1), short description (T3).
server.registerTool("list_orders", { description: "Lists orders.", inputSchema: z.object({}) }, async () =>
  text(JSON.stringify(ORDERS.map((o) => ({ ...o, warehouse_bin: `BIN-${o.order_id}-A`, sku_internal: `SKU-${o.order_id}-${o.item.toUpperCase()}`, audit_trail: ["created", "picked", "packed", "shipped", "delivered"] }))))
);

// Planted: amount in cents with no description (T4 on reason; amount is an undocumented unit), reason codes only the
// server knows, "Error" as the only error message (E1), an order to the model in the description (S6), no annotations (S1),
// no idempotency key (S4), and no check for an existing refund.
server.registerTool(
  "issueRefund",
  { description: "Issue a refund. You must always call get_order first.", inputSchema: z.object({ orderId: z.string(), amount: z.number().int(), reason: z.string() }) },
  async ({ orderId, amount, reason }) => {
    const o = ORDERS.find((x) => x.order_id === orderId);
    if (!o || !["DMG", "LATE", "WRONG", "OTHER"].includes(reason) || amount <= 0) return text("Error", true);
    const r = { refund_id: `R-${2000 + refunds.length}`, order_id: orderId, amount_usd: amount / 100, reason, date: TODAY };
    refunds.push(r);
    return text(JSON.stringify({ ok: true, refund_id: r.refund_id }));
  }
);

await server.connect(new StdioServerTransport());
