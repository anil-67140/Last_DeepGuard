import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { Loader2, Save, Plus, RotateCcw } from "lucide-react";
import { currencyAPI } from "../../utils/api";
import { Notice, SkeletonTable } from "../../components/ui";
import { IconSearch } from "../../components/icons";

/**
 * Currencies of the admin's organization: the base currency (totals and rule limits are written in it) and the
 * conversion rate of every currency to US Dollar. Files in any currency can be analysed; the AI model itself was
 * trained with 15 currencies, and amounts in any other one are scored as their US Dollar value.
 */
const errText = (e) => e?.response?.data?.error || e?.message || "Request failed";
const fmtRate = (v) =>
  v == null ? "—" : v >= 1 ? Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 }) : Number(v).toPrecision(4);

export default function CurrencyTab() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [base, setBase] = useState("USD");
  const [edits, setEdits] = useState({}); // code → new rate (string), or null = back to default / remove
  const [added, setAdded] = useState({}); // code → name of the organization's own new currencies
  const [form, setForm] = useState({ code: "", name: "", usd: "" });
  const [q, setQ] = useState("");
  const [onlyModel, setOnlyModel] = useState(false);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const load = () =>
    currencyAPI
      .get()
      .then((r) => {
        setData(r.data);
        setBase(r.data.base);
        setEdits({});
        setAdded({});
        setError(null);
      })
      .catch((e) => setError(errText(e)));
  useEffect(() => {
    load();
  }, []);

  const rows = useMemo(() => {
    if (!data) return [];
    const list = [
      ...data.currencies,
      ...Object.entries(added).map(([code, name]) => ({ code, name, usd: null, custom: true, model: false, isNew: true })),
    ];
    const needle = q.trim().toLowerCase();
    return list.filter((c) => (!onlyModel || c.model) && (!needle || c.code.toLowerCase().includes(needle) || c.name.toLowerCase().includes(needle)));
  }, [data, added, q, onlyModel]);

  const dirty = data && (base !== data.base || Object.keys(edits).length > 0 || Object.keys(added).length > 0);
  const rateOf = (c) => (c.code in edits ? edits[c.code] : c.usd);
  const baseRow = data?.currencies.find((c) => c.code === base);

  const addCurrency = (e) => {
    e.preventDefault();
    const code = form.code.trim().toUpperCase();
    if (!/^[A-Z0-9]{2,8}$/.test(code)) return toast.error("A currency code is 2–8 capital letters or digits, e.g. XAU");
    if (data.currencies.some((c) => c.code === code) || added[code]) return toast.error(`${code} is already in the list`);
    if (!form.name.trim()) return toast.error("Give the currency a name");
    if (!(Number(form.usd) > 0)) return toast.error("Give its rate: how many US Dollars one unit is worth");
    setAdded((a) => ({ ...a, [code]: form.name.trim() }));
    setEdits((x) => ({ ...x, [code]: form.usd }));
    setForm({ code: "", name: "", usd: "" });
  };

  const save = async () => {
    if (reason.trim().length < 5) {
      toast.error("Write why the currency settings change (it goes to the audit log)");
      document.getElementById("currency-reason")?.focus();
      return;
    }
    const rates = {};
    for (const [code, v] of Object.entries(edits)) {
      if (v === null) rates[code] = null;
      else if (!(Number(v) > 0)) return toast.error(`The rate of ${code} must be a positive number`);
      else rates[code] = Number(v);
    }
    const names = { ...added };
    for (const [code, v] of Object.entries(edits)) if (v === null && data.currencies.find((c) => c.code === code)?.custom) names[code] = null;
    setSaving(true);
    try {
      const r = await currencyAPI.save({ base, rates, ...(Object.keys(names).length ? { names } : {}) }, reason.trim());
      setData(r.data);
      setBase(r.data.base);
      setEdits({});
      setAdded({});
      setReason("");
      toast.success("Currency settings saved. Files analysed from now on use them.");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setSaving(false);
    }
  };

  if (error) return <Notice tone="error">Could not load the currency settings: {error}</Notice>;
  if (!data) return <SkeletonTable rows={6} cols={4} />;

  return (
    <div className="space-y-6">
      <div className="card-glass">
        <h3 className="text-sm font-semibold text-white">Currencies and conversion rates</h3>
        <p className="text-xs text-slate-400 mt-1 leading-relaxed max-w-3xl">
          Files can hold payments in any currency, sent to or received from other countries. Every amount is kept as it
          is and also valued in US Dollar, so transfers in different currencies are compared on their real size. The AI
          model was trained with 15 currencies (marked <span className="text-sky-300">model</span>); amounts in any
          other currency are scored as their US Dollar value. {data.note}: check them before using DeepGuard for real
          work. A change applies to files analysed from then on; earlier analyses keep the values of their own day.
        </p>
      </div>

      <div className="card-glass grid md:grid-cols-[18rem_1fr] gap-4 items-start">
        <label className="block">
          <span className="label">Base currency</span>
          <select className="input w-full" value={base} onChange={(e) => setBase(e.target.value)}>
            {[...data.currencies, ...Object.entries(added).map(([code, name]) => ({ code, name }))].map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} · {c.name}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs text-slate-400 md:pt-6 leading-relaxed">
          The currency your organization reports in. The amount limits of the AML rules (Structuring, Pass-through) are
          written in it
          {baseRow && base !== "USD" ? `: a limit of 10,000 means 10,000 ${base}, about ${fmtRate(10000 * (rateOf(baseRow) || 0))} USD` : ""}.
        </p>
      </div>

      <div className="card-glass">
        <div className="flex flex-wrap items-center gap-3 mb-3">
          <h3 className="text-sm font-semibold text-white mr-auto">Rates</h3>
          <label className="flex items-center gap-1.5 text-xs text-slate-400 cursor-pointer">
            <input type="checkbox" checked={onlyModel} onChange={(e) => setOnlyModel(e.target.checked)} /> Only the model's 15
          </label>
          <label className="relative">
            <IconSearch className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input className="input text-xs !py-1.5 pl-8 w-52" placeholder="Code or name…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search currencies" />
          </label>
        </div>
        <div className="max-h-[28rem] overflow-y-auto border border-slate-800 rounded-lg">
          <table className="dg-table w-full text-xs">
            <thead className="sticky top-0 bg-slate-900 z-10">
              <tr>
                <th>Currency</th>
                <th className="text-right">1 unit in USD</th>
                <th className="text-right">1 USD in this currency</th>
                <th className="text-right">Default</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const v = rateOf(c);
                const changed = c.code in edits;
                return (
                  <tr key={c.code} className={changed ? "bg-sky-500/5" : ""}>
                    <td className="px-4 py-1.5">
                      <span className="font-mono text-slate-100">{c.code}</span> <span className="text-slate-400">{c.name}</span>
                      {c.model && <span className="chip !px-1.5 !py-0 text-[10px] ml-2 text-sky-300 border-sky-500/30 bg-sky-500/10" title="One of the 15 currencies the AI model was trained with">model</span>}
                      {c.custom && <span className="chip !px-1.5 !py-0 text-[10px] ml-2 text-amber-300 border-amber-500/30 bg-amber-500/10">added</span>}
                      {c.code === base && <span className="chip !px-1.5 !py-0 text-[10px] ml-2 text-emerald-300 border-emerald-500/30 bg-emerald-500/10">base</span>}
                    </td>
                    <td className="px-4 py-1.5 text-right">
                      {c.code === "USD" ? (
                        <span className="text-slate-400">1</span>
                      ) : v === null ? (
                        <span className="text-slate-500">{c.custom ? "removed" : "default"}</span>
                      ) : (
                        <input
                          type="number"
                          step="any"
                          min="0"
                          className="input !w-32 text-xs !py-1 text-right tabular-nums"
                          value={v}
                          aria-label={`US Dollars for one ${c.code}`}
                          onChange={(e) => setEdits((x) => ({ ...x, [c.code]: e.target.value }))}
                        />
                      )}
                    </td>
                    <td className="px-4 py-1.5 text-right tabular-nums text-slate-400">{Number(v) > 0 ? fmtRate(1 / Number(v)) : "—"}</td>
                    <td className="px-4 py-1.5 text-right tabular-nums text-slate-500">{fmtRate(c.defaultUsd)}</td>
                    <td className="px-4 py-1.5 text-right whitespace-nowrap">
                      {(c.changed || changed) && !c.isNew && c.code !== "USD" && (
                        <button
                          className="icon-btn"
                          title={c.custom ? "Remove this currency" : "Back to the default rate"}
                          aria-label={c.custom ? `Remove ${c.code}` : `Reset ${c.code} to the default rate`}
                          onClick={() =>
                            setEdits((x) => {
                              const n = { ...x };
                              if (c.changed || c.custom) n[c.code] = null;
                              else delete n[c.code];
                              return n;
                            })
                          }
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <form onSubmit={addCurrency} className="mt-4 grid sm:grid-cols-[8rem_1fr_10rem_auto] gap-2 items-end">
          <label className="block">
            <span className="text-[11px] text-slate-400">New code</span>
            <input className="input text-xs w-full font-mono uppercase" maxLength={8} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="XAU" />
          </label>
          <label className="block">
            <span className="text-[11px] text-slate-400">Name</span>
            <input className="input text-xs w-full" maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Gold (troy ounce)" />
          </label>
          <label className="block">
            <span className="text-[11px] text-slate-400">1 unit in USD</span>
            <input type="number" step="any" min="0" className="input text-xs w-full" value={form.usd} onChange={(e) => setForm({ ...form, usd: e.target.value })} />
          </label>
          <button className="btn-secondary text-xs h-9">
            <Plus className="w-3.5 h-3.5" /> Add currency
          </button>
        </form>
      </div>

      <div className="card-glass space-y-3">
        <label htmlFor="currency-reason" className="text-sm font-semibold text-white">
          Reason for the change
        </label>
        <textarea
          id="currency-reason"
          className="input w-full text-xs min-h-[56px]"
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Rates updated from the central bank's rate sheet of 2 January"
        />
        <div className="flex items-center gap-2">
          <button className="btn-primary text-xs" onClick={save} disabled={saving || !dirty}>
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save currency settings
          </button>
          {dirty && (
            <button className="btn-ghost text-xs" onClick={load}>
              Discard changes
            </button>
          )}
          {data.updatedAt && (
            <span className="text-[11px] text-slate-500 ml-auto">
              Last changed {new Date(data.updatedAt).toLocaleString()}
              {data.updatedBy?.email ? ` by ${data.updatedBy.email}` : ""}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
