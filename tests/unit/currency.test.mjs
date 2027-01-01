// node --test tests/unit/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import currencies from "../../backend-node/src/config/currencies.js";
import currency from "../../backend-node/src/services/currency.service.js";

const conv = () => currency.converter(currency.resolve({}));

test("a currency is recognised by its code, its name or a common spelling", () => {
  const { codeOf } = currencies;
  assert.equal(codeOf("USD"), "USD");
  assert.equal(codeOf("us dollar"), "USD");
  assert.equal(codeOf("US Dollar"), "USD");
  assert.equal(codeOf("pkr"), "PKR");
  assert.equal(codeOf("Pakistani Rupee"), "PKR");
  assert.equal(codeOf("UAE Dirham"), "AED");
  assert.equal(codeOf("Rupee"), "INR"); // as in the training data
  assert.equal(codeOf("Sea shells"), null);
  assert.equal(codeOf(""), null);
});

test("the model's 15 currencies keep their training label, others are stored by ISO code", () => {
  const c = conv();
  assert.equal(c.info("USD").label, "US Dollar");
  assert.equal(c.info("euro").label, "Euro");
  assert.equal(c.info("Pakistani Rupee").label, "PKR");
  assert.equal(c.info("XYZ").label, "XYZ");
  assert.equal(currencies.MODEL_LABELS.size, 15);
});

test("a currency the model does not know is sent to it as its US Dollar value", () => {
  const c = conv();
  const tx = { amount_paid: 500000, payment_currency: "PKR", amount_received: 500000, receiving_currency: "PKR", amount_paid_usd: 1800 };
  const m = c.modelRow(tx);
  assert.equal(m.payment_currency, "US Dollar");
  assert.equal(m.amount_paid, 1800);
  assert.equal(m.receiving_currency, "US Dollar");
  assert.equal("amount_paid_usd" in m, false); // helper fields are not sent to the engine
  assert.equal(tx.amount_paid, 500000); // the saved row is not changed
});

test("a currency the model knows is sent as it is, and an unknown one too", () => {
  const c = conv();
  assert.deepEqual(c.modelRow({ amount_paid: 100, payment_currency: "Yen", amount_received: 100, receiving_currency: "Yen" }), {
    amount_paid: 100,
    payment_currency: "Yen",
    amount_received: 100,
    receiving_currency: "Yen",
  });
  const u = c.modelRow({ amount_paid: 7, payment_currency: "XYZ", amount_received: 7, receiving_currency: "XYZ" });
  assert.equal(u.payment_currency, "XYZ");
  assert.equal(u.amount_paid, 7);
  const s = c.summary();
  assert.equal(s.convertedForModel.XYZ, undefined);
  assert.equal(s.unknown.XYZ, 1);
});

test("US Dollar values use the organization's own rates", () => {
  const c = currency.converter(currency.resolve({ base: "PKR", rates: { PKR: 0.004 } }));
  assert.equal(c.usd(1000, "PKR"), 4);
  assert.equal(c.usd(1000, "US Dollar"), 1000);
  assert.equal(c.usd(1000, "XYZ"), null);
  assert.equal(c.summary().base, "PKR");
});

test("settings are checked before they are saved", () => {
  assert.throws(() => currency.validate({ rates: { USD: 2 } }), /always 1/);
  assert.throws(() => currency.validate({ rates: { PKR: 0 } }), /positive/);
  assert.throws(() => currency.validate({ base: "NOPE" }), /not a known currency/);
  assert.throws(() => currency.validate({ names: { EUR: "Euro again" } }), /already a known currency/);
  assert.throws(() => currency.validate({ names: { ZZC: "Zed" } }), /Give ZZC a rate/);
  const next = currency.validate({ names: { ZZC: "Zed" }, rates: { ZZC: 2 }, base: "zzc" });
  assert.equal(next.base, "ZZC");
  // removing an own currency takes its rate with it
  const gone = currency.validate({ names: { ZZC: null }, rates: { ZZC: null } }, next);
  assert.equal(gone.names.ZZC, undefined);
  assert.equal(gone.rates.ZZC, undefined);
});
