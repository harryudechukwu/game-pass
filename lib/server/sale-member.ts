import type { Purchase } from "@/lib/server/types";

// Moving a sale to the right member when it was logged on the wrong number.

type SaleKeys = Pick<Purchase, "_id" | "playerId" | "orderId" | "entrySource" | "attendantId" | "createdAt">;

// Every line logged in the same order as this sale. A missed sale entered later
// is always a single line. Older sales have no order id, but the lines of one
// order share the same member, attendant and timestamp. Voided lines stay put.
export function orderLinesFilter(sale: SaleKeys) {
  if (sale.entrySource === "manual") return { _id: sale._id, playerId: sale.playerId, voidedAt: null };
  if (sale.orderId) return { orderId: sale.orderId, playerId: sale.playerId, voidedAt: null };
  return { playerId: sale.playerId, attendantId: sale.attendantId, createdAt: sale.createdAt, entrySource: { $exists: false }, voidedAt: null };
}

// Rewards a member has already claimed that their remaining spend no longer covers.
export function uncoveredRewards<T extends { spendRequiredKobo: number }>(claimed: readonly T[], spentKobo: number): T[] {
  return claimed.filter((reward) => spentKobo < reward.spendRequiredKobo);
}
