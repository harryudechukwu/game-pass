import test from "node:test";
import assert from "node:assert/strict";
import { orderLinesFilter, uncoveredRewards } from "../lib/server/sale-member.ts";
import { formatPhone } from "../lib/format.ts";

const sale = { _id: "pur_1", playerId: "ply_wrong", orderId: "ord_1", attendantId: "att_1", createdAt: 1000 };

test("changing the number moves every line of the order that isn't voided", () => {
  assert.deepEqual(orderLinesFilter(sale), { orderId: "ord_1", playerId: "ply_wrong", voidedAt: null });
});

test("a missed sale entered later moves on its own", () => {
  assert.deepEqual(orderLinesFilter({ ...sale, orderId: undefined, attendantId: null, entrySource: "manual" }), { _id: "pur_1", playerId: "ply_wrong", voidedAt: null });
});

test("older sales without an order id are matched by member, attendant and time", () => {
  assert.deepEqual(orderLinesFilter({ ...sale, orderId: undefined }), {
    playerId: "ply_wrong", attendantId: "att_1", createdAt: 1000, entrySource: { $exists: false }, voidedAt: null,
  });
});

test("only claimed rewards above the remaining spend are flagged", () => {
  const claimed = [{ name: "Free scoop", spendRequiredKobo: 500000 }, { name: "Free hour", spendRequiredKobo: 1000000 }];
  assert.deepEqual(uncoveredRewards(claimed, 500000).map((r) => r.name), ["Free hour"]);
  assert.deepEqual(uncoveredRewards(claimed, 1000000), []);
});

test("phone numbers are grouped for reading back, anything unusual is left alone", () => {
  assert.equal(formatPhone("08012345678"), "0801 234 5678");
  assert.equal(formatPhone("0801 2345678"), "0801 234 5678");
  assert.equal(formatPhone("+2348012345678"), "+234 801 234 5678");
  assert.equal(formatPhone("0801234567"), "0801234567");
});
