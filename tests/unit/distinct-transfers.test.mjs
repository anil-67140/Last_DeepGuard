import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { keepDistinct } = createRequire(import.meta.url)("../../backend-node/src/services/distinctTransfers.js");

const tx = (jobId, transactionId, extra = {}) => ({ jobId, transactionId, timestamp: new Date("2022-09-01"), account: "A", toAccount: "B", amountPaid: 693, riskScore: 97.2, ...extra });

test("the same transfer in two uploads is kept once, even if its row number moved", () => {
  assert.equal(keepDistinct([tx("j1", "TX-5"), tx("j2", "TX-6")]).length, 1);
});
test("equal rows inside one file are all kept", () => {
  assert.equal(keepDistinct([tx("j1", "TX-5"), tx("j1", "TX-6"), tx("j2", "TX-5")]).length, 2);
});
test("different real IDs or amounts are different transfers", () => {
  assert.equal(keepDistinct([tx("j1", "PAY-1"), tx("j2", "PAY-2")]).length, 2);
  assert.equal(keepDistinct([tx("j1", "TX-1"), tx("j2", "TX-1", { amountPaid: 694 })]).length, 2);
});
test("the reviewed copy is the one shown", () => {
  assert.equal(keepDistinct([tx("j1", "TX-1"), tx("j2", "TX-1", { reviewStatus: "closed" })])[0].reviewStatus, "closed");
});
