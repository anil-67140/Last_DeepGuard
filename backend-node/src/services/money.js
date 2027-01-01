/**
 * US Dollar value of an amount, so payments in different currencies can be compared, sorted and matched.
 *
 * Transactions analysed since multi-currency support carry their own US Dollar value (amountPaidUsd /
 * amountReceivedUsd, at the organization's rate of that day: services/currency.service.js). For older rows the value
 * is worked out from the default rates of config/currencies.js. The rates are estimates for ranking and rule limits,
 * not for accounting.
 */
const { CURRENCIES, codeOf } = require("../config/currencies");

// every spelling that is stored as a currency label: ISO code, training label ("US Dollar"), name
const RATES = CURRENCIES.map((c) => [c.usd, [...new Set([c.code, c.name, ...(c.model ? [c.model] : [])])]]);

/** null when the currency is unknown */
function toUsd(amount, currency, usd) {
  if (Number.isFinite(usd)) return usd;
  const code = codeOf(currency);
  const c = code && CURRENCIES.find((x) => x.code === code);
  return !c || !Number.isFinite(amount) ? null : amount * c.usd;
}

/**
 * The same as a MongoDB expression (null when the currency is unknown): the stored US Dollar value, or else the
 * amount at the default rate. usdField defaults to `${amountField}Usd` (amountPaid → amountPaidUsd).
 */
const usdExpr = (amountField, currencyField, usdField = `${amountField}Usd`) => ({
  $ifNull: [
    `$${usdField}`,
    {
      $multiply: [
        `$${amountField}`,
        { $switch: { branches: RATES.map(([rate, names]) => ({ case: { $in: [`$${currencyField}`, names] }, then: rate })), default: null } },
      ],
    },
  ],
});

/** Expected loss of one alert if nobody acts: its amount × the chance (risk score) that it is laundering. */
function expectedLoss(amount, currency, riskScore, usd) {
  const v = toUsd(amount, currency, usd);
  return v === null ? null : (v * (riskScore || 0)) / 100;
}
const expectedLossExpr = (amountField, currencyField, usdField) => ({
  $multiply: [usdExpr(amountField, currencyField, usdField), { $divide: ["$riskScore", 100] }],
});

module.exports = { toUsd, usdExpr, expectedLoss, expectedLossExpr, RATES };
