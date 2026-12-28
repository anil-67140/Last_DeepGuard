// node --test tests/unit
import test from "node:test";
import assert from "node:assert/strict";
import { cheapest, nearestPoint, totalCost, stepIndex, scoreText, COST_STEPS } from "../../frontend/src/utils/costThreshold.js";

const curve = [
  { threshold: 0.48, alerts: 1332, missed: 645 },
  { threshold: 0.0037, alerts: 8800, missed: 236 },
  { threshold: 0.0003, alerts: 39289, missed: 127 },
];

test("cost adds alerts and missed frauds", () => assert.equal(totalCost(curve[0], { alert: 1, missed: 100 }), 65832));
test("dear alerts keep the threshold high", () => assert.equal(cheapest(curve, { alert: 1, missed: 1 }).threshold, 0.48));
test("1:100 lowers it", () => assert.equal(cheapest(curve, { alert: 1, missed: 100 }).threshold, 0.0037));
test("very dear fraud lowers it further", () => assert.equal(cheapest(curve, { alert: 1, missed: 1000 }).threshold, 0.0003));
test("only the ratio matters", () => assert.equal(cheapest(curve, { alert: 50, missed: 5000 }).threshold, 0.0037));
test("no curve, no suggestion", () => assert.equal(cheapest([], { alert: 1, missed: 1 }), null));
test("current setting maps to the nearest measured point", () => {
  assert.equal(nearestPoint(curve, 0.5).threshold, 0.48);
  assert.equal(nearestPoint(curve, 0).threshold, 0.0003);
});
test("slider steps round-trip", () => COST_STEPS.forEach((s, i) => assert.equal(stepIndex(s), i)));
test("low thresholds are not shown as 0", () => assert.deepEqual([48.1, 3.71, 0.37, 0].map(scoreText), ["48", "3.7", "0.37", "0"]));
