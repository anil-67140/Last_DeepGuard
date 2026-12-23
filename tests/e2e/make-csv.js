// Writes an IBM-AML-shaped CSV of synthetic transactions:  node make-csv.js out.csv 5000
const fs = require("fs");
const [out, nArg] = process.argv.slice(2);
const n = Number(nArg || 5000);
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const accounts = Array.from({ length: Math.max(50, Math.floor(n / 4)) }, () => (0x80000000 + Math.floor(rnd() * 0x0fffffff)).toString(16).toUpperCase().slice(0, 8));
const formats = ["ACH", "Bitcoin", "Cash", "Cheque", "Credit Card", "Reinvestment", "Wire"];
const currencies = ["US Dollar", "Euro", "Yuan", "UK Pound", "Rupee"];
const t0 = Date.UTC(2022, 8, 1);
const lines = ["Timestamp,From Bank,Account,To Bank,Account,Amount Received,Receiving Currency,Amount Paid,Payment Currency,Payment Format,Is Laundering"];
const times = Array.from({ length: n }, () => t0 + Math.floor(rnd() * 5 * 86400) * 1000).sort((a, b) => a - b);
for (let i = 0; i < n; i++) {
  const d = new Date(times[i]);
  const ts = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCDate()).padStart(2, "0")} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  const amt = Math.round(Math.exp(7 + 1.8 * (rnd() + rnd() + rnd() - 1.5)) * 100) / 100;
  const cur = pick(currencies);
  lines.push(`${ts},${1 + Math.floor(rnd() * 3000)},${pick(accounts)},${1 + Math.floor(rnd() * 3000)},${pick(accounts)},${amt},${cur},${amt},${cur},${pick(formats)},${rnd() < 0.002 ? 1 : 0}`);
}
fs.writeFileSync(out, lines.join("\n") + "\n");
console.log(`wrote ${n} rows to ${out}`);
