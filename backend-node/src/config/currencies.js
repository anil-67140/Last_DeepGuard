/**
 * Currencies DeepGuard understands, with default conversion rates to US Dollar.
 *
 * - `usd` is how many US Dollars one unit is worth. These are APPROXIMATE REFERENCE RATES (2025 levels), so that
 *   amounts in different currencies can be compared, ranked and checked against rule limits. They are not for
 *   accounting: each organization's admin can update them in Admin panel → Currencies.
 * - `model` is the label of the 15 currencies the AI model was trained with (IBM AML dataset). Amounts in these are
 *   sent to the model as they are. Amounts in any other currency are converted to US Dollar before scoring, because
 *   the model has never seen them (see services/currency.service.js → modelInput).
 * - "Rupee" on its own means Indian Rupee, as in the training data. Pakistani Rupee is "PKR" / "Pakistani Rupee".
 */
const LIST = [
  // code, name, usd per unit, aliases, model label (only the 15 training currencies)
  ["USD", "US Dollar", 1, ["us dollar", "dollar", "usdollar", "$", "us$"], "US Dollar"],
  ["EUR", "Euro", 1.08, ["euro", "€"], "Euro"],
  ["GBP", "UK Pound", 1.27, ["uk pound", "pound", "pound sterling", "sterling", "£"], "UK Pound"],
  ["CHF", "Swiss Franc", 1.13, ["swiss franc"], "Swiss Franc"],
  ["CAD", "Canadian Dollar", 0.73, ["canadian dollar"], "Canadian Dollar"],
  ["AUD", "Australian Dollar", 0.66, ["australian dollar"], "Australian Dollar"],
  ["CNY", "Yuan", 0.138, ["yuan", "renminbi", "rmb", "chinese yuan"], "Yuan"],
  ["JPY", "Yen", 0.0067, ["yen", "japanese yen", "¥"], "Yen"],
  ["INR", "Rupee", 0.0117, ["rupee", "indian rupee", "₹"], "Rupee"],
  ["RUB", "Ruble", 0.011, ["ruble", "rouble", "russian ruble"], "Ruble"],
  ["MXN", "Mexican Peso", 0.052, ["mexican peso"], "Mexican Peso"],
  ["BRL", "Brazil Real", 0.18, ["brazil real", "brazilian real", "real"], "Brazil Real"],
  ["SAR", "Saudi Riyal", 0.2667, ["saudi riyal", "riyal"], "Saudi Riyal"],
  ["ILS", "Shekel", 0.27, ["shekel", "israeli shekel", "new shekel"], "Shekel"],
  ["BTC", "Bitcoin", 95000, ["bitcoin", "xbt"], "Bitcoin"],

  // South Asia and the Middle East
  ["PKR", "Pakistani Rupee", 0.0036, ["pakistani rupee", "pakistan rupee", "rs", "rs."]],
  ["BDT", "Bangladeshi Taka", 0.0082, ["taka", "bangladeshi taka"]],
  ["LKR", "Sri Lankan Rupee", 0.0033, ["sri lankan rupee"]],
  ["NPR", "Nepalese Rupee", 0.0073, ["nepalese rupee", "nepali rupee"]],
  ["AFN", "Afghan Afghani", 0.014, ["afghani", "afghan afghani"]],
  ["MVR", "Maldivian Rufiyaa", 0.065, ["rufiyaa"]],
  ["IRR", "Iranian Rial", 0.0000238, ["iranian rial"]],
  ["AED", "UAE Dirham", 0.2723, ["dirham", "uae dirham", "emirati dirham"]],
  ["QAR", "Qatari Riyal", 0.2747, ["qatari riyal"]],
  ["KWD", "Kuwaiti Dinar", 3.25, ["kuwaiti dinar"]],
  ["BHD", "Bahraini Dinar", 2.653, ["bahraini dinar"]],
  ["OMR", "Omani Rial", 2.597, ["omani rial"]],
  ["JOD", "Jordanian Dinar", 1.41, ["jordanian dinar"]],
  ["IQD", "Iraqi Dinar", 0.00076, ["iraqi dinar"]],
  ["LBP", "Lebanese Pound", 0.0000112, ["lebanese pound"]],
  ["SYP", "Syrian Pound", 0.000077, ["syrian pound"]],
  ["YER", "Yemeni Rial", 0.004, ["yemeni rial"]],
  ["EGP", "Egyptian Pound", 0.02, ["egyptian pound"]],
  ["TRY", "Turkish Lira", 0.025, ["lira", "turkish lira"]],

  // Central Asia, Caucasus, Eastern Europe
  ["KZT", "Kazakhstani Tenge", 0.0019, ["tenge"]],
  ["UZS", "Uzbekistani Som", 0.000078, ["uzbek som"]],
  ["KGS", "Kyrgyzstani Som", 0.0115, ["kyrgyz som"]],
  ["TJS", "Tajikistani Somoni", 0.094, ["somoni"]],
  ["TMT", "Turkmenistani Manat", 0.2857, ["turkmen manat"]],
  ["AZN", "Azerbaijani Manat", 0.588, ["azerbaijani manat", "manat"]],
  ["GEL", "Georgian Lari", 0.36, ["lari"]],
  ["AMD", "Armenian Dram", 0.0026, ["dram"]],
  ["UAH", "Ukrainian Hryvnia", 0.024, ["hryvnia"]],
  ["BYN", "Belarusian Ruble", 0.31, ["belarusian ruble"]],
  ["PLN", "Polish Zloty", 0.25, ["zloty"]],
  ["CZK", "Czech Koruna", 0.043, ["czech koruna"]],
  ["HUF", "Hungarian Forint", 0.0027, ["forint"]],
  ["RON", "Romanian Leu", 0.22, ["romanian leu", "leu"]],
  ["BGN", "Bulgarian Lev", 0.55, ["lev"]],
  ["RSD", "Serbian Dinar", 0.0092, ["serbian dinar"]],

  // Western and Northern Europe
  ["SEK", "Swedish Krona", 0.095, ["swedish krona"]],
  ["NOK", "Norwegian Krone", 0.093, ["norwegian krone"]],
  ["DKK", "Danish Krone", 0.145, ["danish krone"]],
  ["ISK", "Icelandic Krona", 0.0073, ["icelandic krona"]],

  // East and South-East Asia, Oceania
  ["HKD", "Hong Kong Dollar", 0.128, ["hong kong dollar"]],
  ["SGD", "Singapore Dollar", 0.74, ["singapore dollar"]],
  ["KRW", "South Korean Won", 0.00072, ["won", "korean won"]],
  ["TWD", "Taiwan Dollar", 0.031, ["taiwan dollar", "new taiwan dollar"]],
  ["THB", "Thai Baht", 0.029, ["baht"]],
  ["MYR", "Malaysian Ringgit", 0.22, ["ringgit"]],
  ["IDR", "Indonesian Rupiah", 0.000062, ["rupiah"]],
  ["PHP", "Philippine Peso", 0.0175, ["philippine peso"]],
  ["VND", "Vietnamese Dong", 0.000039, ["dong"]],
  ["MMK", "Myanmar Kyat", 0.00048, ["kyat"]],
  ["KHR", "Cambodian Riel", 0.00025, ["riel"]],
  ["MNT", "Mongolian Tugrik", 0.00029, ["tugrik"]],
  ["NZD", "New Zealand Dollar", 0.6, ["new zealand dollar"]],

  // Africa
  ["ZAR", "South African Rand", 0.055, ["rand"]],
  ["NGN", "Nigerian Naira", 0.00065, ["naira"]],
  ["KES", "Kenyan Shilling", 0.0077, ["kenyan shilling"]],
  ["TZS", "Tanzanian Shilling", 0.00038, ["tanzanian shilling"]],
  ["UGX", "Ugandan Shilling", 0.00027, ["ugandan shilling"]],
  ["ETB", "Ethiopian Birr", 0.0075, ["birr"]],
  ["GHS", "Ghanaian Cedi", 0.065, ["cedi"]],
  ["MAD", "Moroccan Dirham", 0.1, ["moroccan dirham"]],
  ["DZD", "Algerian Dinar", 0.0074, ["algerian dinar"]],
  ["TND", "Tunisian Dinar", 0.32, ["tunisian dinar"]],
  ["XOF", "West African CFA Franc", 0.00165, ["cfa franc bceao"]],
  ["XAF", "Central African CFA Franc", 0.00165, ["cfa franc beac"]],

  // The Americas
  ["ARS", "Argentine Peso", 0.00085, ["argentine peso"]],
  ["CLP", "Chilean Peso", 0.00105, ["chilean peso"]],
  ["COP", "Colombian Peso", 0.00025, ["colombian peso"]],
  ["PEN", "Peruvian Sol", 0.27, ["sol", "peruvian sol"]],

  // Crypto besides Bitcoin
  ["ETH", "Ether", 3200, ["ethereum", "ether"]],
  ["USDT", "Tether", 1, ["tether"]],
];

const key = (s) => String(s ?? "").trim().toLowerCase().replace(/[^a-z0-9$€£¥₹]/g, "");

const CURRENCIES = LIST.map(([code, name, usd, aliases, model]) => ({ code, name, usd, aliases, model: model || null }));
const BY_CODE = new Map(CURRENCIES.map((c) => [c.code, c]));
const LOOKUP = new Map();
for (const c of CURRENCIES) for (const a of [c.code, c.name, ...c.aliases, ...(c.model ? [c.model] : [])]) LOOKUP.set(key(a), c.code);

/** The 15 labels of the training data, as the model expects them. */
const MODEL_LABELS = new Set(CURRENCIES.filter((c) => c.model).map((c) => c.model));

/**
 * ISO code for whatever a file calls a currency ("USD", "US Dollar", "Pakistani Rupee", "aed"...), or null.
 * `extra` are an organization's own currencies (code → {name}), which are matched by code and name too.
 */
function codeOf(raw, extra) {
  const k = key(raw);
  if (!k) return null;
  const hit = LOOKUP.get(k);
  if (hit) return hit;
  if (extra)
    for (const [code, c] of Object.entries(extra)) if (key(code) === k || (c?.name && key(c.name) === k)) return code;
  return null;
}

/**
 * The label stored with the transaction: the training label for the model's 15 currencies (so earlier analyses,
 * charts and the model all agree), the ISO code for every other known currency, the file's own text otherwise.
 */
function storedLabel(raw, code) {
  if (!code) return String(raw ?? "").trim();
  return BY_CODE.get(code)?.model || code;
}

module.exports = { CURRENCIES, BY_CODE, MODEL_LABELS, codeOf, storedLabel, key, RATES_NOTE: "Approximate reference rates (2025 levels)" };
