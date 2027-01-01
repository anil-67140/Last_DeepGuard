/**
 * Currencies of an organization: its base currency (the one totals and rule limits are written in) and its
 * conversion rates to US Dollar (the defaults of config/currencies.js, with the admin's own changes on top).
 *
 * Every saved transaction keeps its original amount and currency, plus the US Dollar value at the rate in force when
 * it was analysed (amountPaidUsd / amountReceivedUsd). Rules, rankings and expected loss use the US Dollar values, so
 * a transfer in Yen, Rupees or Dirhams is compared on its real size.
 */
const Organization = require("../models/Organization.model");
const { CURRENCIES, BY_CODE, MODEL_LABELS, codeOf, storedLabel, RATES_NOTE } = require("../config/currencies");

class CurrencyError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

const CODE_RE = /^[A-Z0-9]{2,8}$/;
const MIN_RATE = 1e-9;
const MAX_RATE = 1e7;

/** Stored settings ({ base, rates: {CODE: usd}, names: {CODE: name} for the organization's own currencies }). */
async function getStored(orgId) {
  if (!orgId) return {};
  const org = await Organization.findOne({ orgId }, { currency: 1 }).lean();
  return org?.currency || {};
}

/** Resolved settings of an organization: base currency and a rate for every known currency. */
async function getSettings(orgId) {
  return resolve(await getStored(orgId));
}

function resolve(stored = {}) {
  const rates = {};
  const names = {};
  for (const c of CURRENCIES) {
    rates[c.code] = c.usd;
    names[c.code] = c.name;
  }
  for (const [code, usd] of Object.entries(stored.rates || {})) if (Number.isFinite(usd)) rates[code] = usd;
  const custom = {};
  for (const [code, name] of Object.entries(stored.names || {})) {
    if (BY_CODE.has(code) || !Number.isFinite(rates[code])) continue;
    names[code] = name;
    custom[code] = { name };
  }
  const base = stored.base && Number.isFinite(rates[stored.base]) ? stored.base : "USD";
  return {
    base,
    rates,
    names,
    custom, // the organization's own currencies (not in the built-in list)
    changed: Object.keys(stored.rates || {}), // codes whose rate the admin set
    updatedAt: stored.updatedAt || null,
    updatedBy: stored.updatedBy || null,
    note: RATES_NOTE,
  };
}

/** Rows for the admin screen. */
function table(s) {
  return Object.keys(s.rates)
    .map((code) => {
      const c = BY_CODE.get(code);
      return {
        code,
        name: s.names[code] || code,
        usd: s.rates[code],
        defaultUsd: c ? c.usd : null,
        changed: s.changed.includes(code),
        custom: !c,
        model: !!c?.model, // one of the 15 currencies the AI model was trained with
      };
    })
    .sort((a, b) => Number(b.model) - Number(a.model) || a.code.localeCompare(b.code));
}

/**
 * Check an update from the admin. Accepted: { base, rates: {CODE: usd | null}, names: {CODE: name | null} }.
 * A rate of null puts a built-in currency back to its default, or removes one of the organization's own.
 */
function validate(update, stored = {}) {
  if (!update || typeof update !== "object") throw new CurrencyError("Nothing to change");
  const next = { rates: { ...(stored.rates || {}) }, names: { ...(stored.names || {}) }, base: stored.base || "USD" };
  if (update.names !== undefined) {
    if (typeof update.names !== "object" || Array.isArray(update.names)) throw new CurrencyError("names must be an object");
    for (const [code, name] of Object.entries(update.names)) {
      if (!CODE_RE.test(code)) throw new CurrencyError(`"${code}" is not a currency code (2–8 capital letters or digits)`);
      if (BY_CODE.has(code)) throw new CurrencyError(`${code} is already a known currency: change its rate instead`);
      if (name === null) {
        delete next.names[code];
        delete next.rates[code];
        continue;
      }
      const n = String(name || "").trim();
      if (!n || n.length > 60) throw new CurrencyError(`Give ${code} a name of 1–60 characters`);
      next.names[code] = n;
    }
  }
  if (update.rates !== undefined) {
    if (typeof update.rates !== "object" || Array.isArray(update.rates)) throw new CurrencyError("rates must be an object");
    for (const [code, usd] of Object.entries(update.rates)) {
      if (!CODE_RE.test(code)) throw new CurrencyError(`"${code}" is not a currency code`);
      if (usd === null) {
        delete next.rates[code];
        continue;
      }
      if (!BY_CODE.has(code) && !next.names[code]) throw new CurrencyError(`${code} is not a known currency: add it with a name first`);
      const v = Number(usd);
      if (!Number.isFinite(v) || v < MIN_RATE || v > MAX_RATE)
        throw new CurrencyError(`The rate of ${code} must be a positive number (US Dollars for one ${code})`);
      if (code === "USD" && v !== 1) throw new CurrencyError("US Dollar is the reference: its rate is always 1");
      next.rates[code] = v;
    }
  }
  // an organization's own currency needs a rate
  for (const code of Object.keys(next.names)) if (!Number.isFinite(next.rates[code])) throw new CurrencyError(`Give ${code} a rate`);
  if (update.base !== undefined) {
    const b = String(update.base || "").toUpperCase();
    if (!BY_CODE.has(b) && !next.names[b]) throw new CurrencyError(`${update.base} is not a known currency`);
    next.base = b;
  }
  return next;
}

async function saveSettings(orgId, update, by) {
  if (!orgId) throw new CurrencyError("Only an organization has its own currency settings");
  const next = validate(update, await getStored(orgId));
  next.updatedAt = new Date();
  next.updatedBy = by || null;
  await Organization.updateOne({ orgId }, { $set: { currency: next } });
  return resolve(next);
}

/**
 * A converter for one analysis: recognises the file's currency names, values amounts in US Dollar and prepares the
 * rows for the AI model. It keeps count of what it did, for the job's record.
 */
function converter(s) {
  const extra = Object.fromEntries(Object.entries(s.custom).map(([code, c]) => [code, c]));
  const cache = new Map();
  const info = (raw) => {
    const k = String(raw ?? "");
    let hit = cache.get(k);
    if (!hit) {
      const code = codeOf(raw, extra);
      const rate = code ? s.rates[code] : undefined;
      hit = { code, label: storedLabel(raw, code), rate: Number.isFinite(rate) ? rate : null, model: MODEL_LABELS.has(storedLabel(raw, code)) };
      cache.set(k, hit);
    }
    return hit;
  };
  const stats = { converted: {}, unknown: {}, currencies: {} };
  const bump = (obj, k) => (obj[k] = (obj[k] || 0) + 1);

  return {
    info,
    usd(amount, raw) {
      const i = info(raw);
      return i.rate === null || !Number.isFinite(amount) ? null : round(amount * i.rate);
    },
    /**
     * The row as the AI model should see it. The model knows 15 currencies; an amount in any other known currency is
     * sent as its US Dollar value (so 500,000 PKR is seen as ~1,800 USD, not as 500,000 of something). The saved row
     * keeps the original amount and currency. A currency with no rate at all is sent as it is (the model then treats
     * it as a currency it has never seen).
     */
    modelRow(tx) {
      const p = info(tx.payment_currency);
      const r = info(tx.receiving_currency);
      bump(stats.currencies, p.label);
      const { amount_paid_usd, amount_received_usd, ...rest } = tx; // eslint-disable-line no-unused-vars
      const out = { ...rest, payment_currency: p.label, receiving_currency: r.label };
      if (!p.model) {
        if (p.rate !== null) {
          out.amount_paid = round(tx.amount_paid * p.rate);
          out.payment_currency = "US Dollar";
          bump(stats.converted, p.label);
        } else bump(stats.unknown, p.label || "(empty)");
      }
      if (!r.model && r.rate !== null) {
        out.amount_received = round(tx.amount_received * r.rate);
        out.receiving_currency = "US Dollar";
      }
      return out;
    },
    /** What the job stores about currencies. */
    summary() {
      const rates = {};
      for (const label of [...Object.keys(stats.converted), ...Object.keys(stats.currencies)]) {
        const i = info(label);
        if (i.code && i.rate !== null) rates[i.code] = i.rate;
      }
      return {
        base: s.base,
        baseRate: s.rates[s.base],
        currencies: stats.currencies, // rows per payment currency
        convertedForModel: stats.converted, // rows whose currency the model does not know, sent as US Dollar
        unknown: stats.unknown, // rows in a currency with no rate: no US Dollar value, not in totals or USD rules
        rates, // the rates used (US Dollars per unit)
        note: s.note,
      };
    },
  };
}

const round = (x) => Math.round(x * 1e4) / 1e4;

/**
 * Transactions analysed before multi-currency support have no US Dollar value yet: give them one at the default
 * rates (null where the currency is unknown). Runs once; a marker in the "migrations" collection remembers it.
 */
async function backfillUsd() {
  const mongoose = require("mongoose");
  const Transaction = require("../models/Transaction.model");
  const { RATES } = require("./money");
  const marks = mongoose.connection.db.collection("migrations");
  if (await marks.findOne({ _id: "currency_usd_v1" })) return 0;
  const rate = (field) => ({
    $switch: { branches: RATES.map(([r, names]) => ({ case: { $in: [`$${field}`, names] }, then: r })), default: null },
  });
  const usd = (amount, cur) => ({ $cond: [{ $eq: [rate(cur), null] }, null, { $round: [{ $multiply: [`$${amount}`, rate(cur)] }, 4] }] });
  const r = await Transaction.updateMany({ amountPaidUsd: { $exists: false } }, [
    { $set: { amountPaidUsd: usd("amountPaid", "paymentCurrency"), amountReceivedUsd: usd("amountReceived", "receivingCurrency") } },
  ]);
  await marks.updateOne({ _id: "currency_usd_v1" }, { $set: { at: new Date(), rows: r.modifiedCount || 0 } }, { upsert: true });
  if (r.modifiedCount) console.log(`💱 Gave ${r.modifiedCount} earlier transaction(s) a US Dollar value (default rates)`);
  return r.modifiedCount || 0;
}

module.exports = { getSettings, saveSettings, resolve, table, validate, converter, backfillUsd, CurrencyError };
