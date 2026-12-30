/**
 * USD value of an amount, so payments in different currencies can be compared, sorted and matched.
 * The rates are the ones the IBM-AML dataset itself uses (median of its US Dollar conversions), the same as in
 * frontend/src/utils/graphModel.js. They are fixed estimates for ranking, not for accounting.
 */
const RATES = [
  [1, ["US Dollar", "USD"]],
  [1.1718, ["Euro", "EUR"]],
  [1.2917, ["UK Pound", "GBP"]],
  [1.0929, ["Swiss Franc", "CHF"]],
  [0.758, ["Canadian Dollar", "CAD"]],
  [0.7078, ["Australian Dollar", "AUD"]],
  [0.14931, ["Yuan", "CNY"]],
  [0.009488, ["Yen", "JPY"]],
  [0.013616, ["Rupee", "INR"]],
  [0.012853, ["Ruble", "RUB"]],
  [0.047297, ["Mexican Peso", "MXN"]],
  [0.1771, ["Brazil Real", "BRL"]],
  [0.26659, ["Saudi Riyal", "SAR"]],
  [0.29612, ["Shekel", "ILS"]],
  [11639, ["Bitcoin", "BTC"]],
];
const RATE = new Map(RATES.flatMap(([rate, names]) => names.map((n) => [n, rate])));

/** null when the currency is unknown */
function toUsd(amount, currency) {
  const r = RATE.get(currency);
  return r === undefined || !Number.isFinite(amount) ? null : amount * r;
}

/** The same as a MongoDB expression (null when the currency is unknown). */
const usdExpr = (amountField, currencyField) => ({
  $multiply: [
    `$${amountField}`,
    { $switch: { branches: RATES.map(([rate, names]) => ({ case: { $in: [`$${currencyField}`, names] }, then: rate })), default: null } },
  ],
});

/** Expected loss of one alert if nobody acts: its amount × the chance (risk score) that it is laundering. */
function expectedLoss(amount, currency, riskScore) {
  const usd = toUsd(amount, currency);
  return usd === null ? null : (usd * (riskScore || 0)) / 100;
}
const expectedLossExpr = (amountField, currencyField) => ({
  $multiply: [usdExpr(amountField, currencyField), { $divide: ["$riskScore", 100] }],
});

module.exports = { toUsd, usdExpr, expectedLoss, expectedLossExpr };
