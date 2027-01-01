// node --test tests/unit/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import cyclesModule from "../../backend-node/src/services/cycles.js";
import money from "../../backend-node/src/services/money.js";

const H = 3600 * 1000;
const opt = { windowMs: 96 * H, maxAccounts: 12, tolerance: 0.2 };
const e = (from, to, hour, usd = 1000) => ({ from, to, t: hour * H, usd });
const hits = (edges, o = {}) => cyclesModule.findCycles(edges, { ...opt, ...o }).hits;

test("A → B → C → A is found, other transfers are not", () =>
  assert.deepEqual(hits([e("X", "A", 0), e("A", "B", 1), e("B", "C", 2), e("C", "A", 3), e("C", "Y", 4)]), [1, 2, 3]));
test("the order of the rows does not matter", () => assert.equal(hits([e("C", "A", 3), e("A", "B", 1), e("B", "C", 2)]).length, 3));
test("two accounts are not a cycle (that is a round trip)", () => assert.deepEqual(hits([e("A", "B", 1), e("B", "A", 2)]), []));
test("payments against the direction of time are not a cycle", () => assert.deepEqual(hits([e("A", "B", 3), e("B", "C", 2), e("C", "A", 1)]), []));
test("a circle slower than the window is ignored", () => assert.deepEqual(hits([e("A", "B", 0), e("B", "C", 50), e("C", "A", 97)]), []));
test("very different amounts are not the same money", () => assert.deepEqual(hits([e("A", "B", 1), e("B", "C", 2, 50), e("C", "A", 3)]), []));
test("an unknown currency is not compared", () => assert.equal(hits([e("A", "B", 1), e("B", "C", 2, null), e("C", "A", 3)]).length, 3));
test("maxAccounts limits the length", () => {
  const ring = ["A", "B", "C", "D", "E"].map((a, i, l) => e(a, l[(i + 1) % 5], i));
  assert.equal(hits(ring, { maxAccounts: 5 }).length, 5);
  assert.equal(hits(ring, { maxAccounts: 4 }).length, 0);
});
test("a circle that visits an account twice is not one cycle", () =>
  // A → B → C → B → A: only two-account loops
  assert.deepEqual(hits([e("A", "B", 1), e("B", "C", 2), e("C", "B", 3), e("B", "A", 4)]), []));
test("a very busy network ends quickly", () => {
  const edges = [];
  for (let i = 0; i < 60; i++) for (let j = 0; j < 60; j++) if (i !== j) edges.push(e(`n${i}`, `n${j}`, (i * 7 + j * 13) % 90));
  const t = Date.now();
  cyclesModule.findCycles(edges, { ...opt, maxSteps: 2000 });
  assert.ok(Date.now() - t < 10000);
});
test("expected loss is the amount in USD times the risk", () => {
  assert.equal(money.expectedLoss(1000, "US Dollar", 50), 500);
  // default rate of config/currencies.js: 1 Yen = 0.0067 USD
  assert.ok(Math.abs(money.expectedLoss(1000000, "Yen", 100) - 6700) < 1);
  // the US Dollar value stored with the transaction wins over the default rate
  assert.equal(money.expectedLoss(1000000, "Yen", 50, 9000), 4500);
  // currencies the model was not trained with are known too (ISO code or name)
  assert.ok(Math.abs(money.expectedLoss(1000000, "PKR", 100) - 3600) < 1);
  assert.ok(Math.abs(money.expectedLoss(1000, "UAE Dirham", 100) - 272.3) < 0.1);
  assert.equal(money.expectedLoss(1000, "Sea shells", 50), null);
});
