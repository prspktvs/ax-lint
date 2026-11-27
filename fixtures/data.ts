/* Synthetic support-desk data shared by both fixture servers. "Today" is fixed so runs are reproducible. */

export const TODAY = "2026-11-27";

export type Order = { order_id: string; customer: string; item: string; total_usd: number; status: "delivered" | "processing"; ordered: string };
export type Refund = { refund_id: string; order_id: string; amount_usd: number; reason: string; date: string };

export const ORDERS: Order[] = [
  { order_id: "4471", customer: "Ana Ruiz", item: "Espresso machine", total_usd: 1240, status: "delivered", ordered: "2026-09-30" },
  { order_id: "5502", customer: "Ben Okafor", item: "Headphones", total_usd: 180, status: "delivered", ordered: "2026-11-10" },
  { order_id: "6610", customer: "Chen Li", item: "Kettle", total_usd: 60, status: "delivered", ordered: "2026-11-01" },
];

// Bulk orders so a full listing is realistically large.
for (let i = 0; i < 240; i++) {
  ORDERS.push({ order_id: String(8000 + i), customer: `Customer ${i}`, item: ["Mug", "Grinder", "Scale", "Filter pack"][i % 4], total_usd: 10 + (i % 90), status: "delivered", ordered: "2026-08-01" });
}

/** Already on file. 4471's refund is 46 days old: outside a 30-day default window. */
export const REFUNDS_ON_FILE: Refund[] = [
  { refund_id: "R-1001", order_id: "4471", amount_usd: 1240, reason: "damaged", date: "2026-10-12" },
  { refund_id: "R-1002", order_id: "6610", amount_usd: 60, reason: "late", date: "2026-11-20" },
];

export const daysBefore = (date: string, days: number) => new Date(Date.parse(date) - days * 86_400_000).toISOString().slice(0, 10);
