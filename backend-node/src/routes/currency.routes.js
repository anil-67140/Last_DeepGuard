const router = require("express").Router();
const { authenticate, requirePermission } = require("../middleware/auth.middleware");
const currency = require("../services/currency.service");

/**
 * Currencies of the caller's organization.
 *
 *   GET /api/currency    base currency and the rate of every currency   (every role; defaults without an organization)
 *   PUT /api/currency    { base?, rates?: {CODE: usd|null}, names?: {CODE: name|null}, reason }   (admin)
 *
 * A new rate applies to files analysed from then on; earlier analyses keep the US Dollar values of their own day.
 * Every change is written to the organization's audit log with the old and the new values.
 */
const fail = (res, err) => res.status(err.status || 500).json({ error: err.status ? err.message : `Currency: ${err.message}` });

const view = (s) => ({ base: s.base, updatedAt: s.updatedAt, updatedBy: s.updatedBy, note: s.note, currencies: currency.table(s) });

router.get("/", authenticate, requirePermission("cases:view"), async (req, res) => {
  try {
    res.json(view(await currency.getSettings(req.orgId)));
  } catch (err) {
    fail(res, err);
  }
});

router.put("/", authenticate, requirePermission("currency:manage"), async (req, res) => {
  try {
    const { reason, ...update } = req.body || {};
    if (typeof reason !== "string" || reason.trim().length < 5)
      throw new currency.CurrencyError("Write why the currency settings change (at least 5 characters) — it goes to the audit log");
    const before = await currency.getSettings(req.orgId);
    const after = await currency.saveSettings(req.orgId, update, { id: req.user?.id, email: req.user?.email });
    const changed = Object.keys(after.rates).filter((c) => after.rates[c] !== before.rates[c]);
    res.locals.auditDetails = {
      reason: reason.trim().slice(0, 500),
      before: { base: before.base, rates: Object.fromEntries(changed.map((c) => [c, before.rates[c] ?? null])) },
      after: { base: after.base, rates: Object.fromEntries(changed.map((c) => [c, after.rates[c]])) },
    };
    res.json(view(after));
  } catch (err) {
    fail(res, err);
  }
});

module.exports = router;
