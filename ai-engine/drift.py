"""
Drift check: does an uploaded file look like the data the models were trained on?

Compares what can be read straight from the rows: amounts, payment formats, currencies and time of day. Account-history
features are left out on purpose, because they differ for every file that starts without earlier history.

A file is sent in batches, so the check has two steps:
    profile(df)       counts of one batch; the gateway adds the batches up
    evaluate(counts)  compares the total with drift_reference.json (made by scripts/build_drift_reference.py)

Measure: Population Stability Index (PSI) with the usual reading: below 0.10 similar, 0.10-0.25 some change, above 0.25
large change. Each file is compared with the whole training period AND with every single training day, and the CLOSEST one
counts. Without that, every normal file would raise a warning: "Reinvestment" payments only occur in the first two days of
the training data, so a perfectly normal later day already differs strongly from the overall average (PSI 1.7).
"""
import numpy as np
import pandas as pd

from features import CURRENCIES, PAYMENT_FORMATS

PSI_SOME, PSI_LARGE = 0.10, 0.25
MIN_ROWS = 300            # fewer rows: random variation alone can look like drift
MIN_SPAN_HOURS = 20       # time of day is only comparable when a file covers about a day
UNKNOWN = "(not in training data)"
UNKNOWN_LIMIT = 0.05      # share of rows with a label the model has never seen
AMOUNTS = ["under 10", "10 – 100", "100 – 1,000", "1,000 – 10,000", "10,000 – 100,000", "100,000 – 1 million",
           "1 – 10 million", "over 10 million"]
HOURS = [f"{h:02d}:00–{h + 2:02d}:59" for h in range(0, 24, 3)]
LABELS = {"amount": "Amounts", "format": "Payment methods", "currency": "Currencies", "hour": "Time of day"}


def _counts(values):
    return {str(k): int(v) for k, v in pd.Series(values).value_counts().items()}


def profile(df):
    """Counts of one batch (columns as built by main._to_frame, labels already normalised)."""
    amt = np.clip(np.floor(np.log10(np.maximum(df["Amount_Paid"].to_numpy("float64"), 1.0))), 0, len(AMOUNTS) - 1).astype(int)
    ts = pd.to_datetime(df["Timestamp"])
    fmt, cur = df["Payment_Format"].astype(str), df["Payment_Currency"].astype(str)
    return {
        "rows": int(len(df)),
        "from": ts.min().isoformat(), "to": ts.max().isoformat(),
        "amount": _counts(np.array(AMOUNTS)[amt]),
        "format": _counts(fmt.where(fmt.isin(PAYMENT_FORMATS), UNKNOWN)),
        "currency": _counts(cur.where(cur.isin(CURRENCIES), UNKNOWN)),
        "hour": _counts(np.array(HOURS)[ts.dt.hour.to_numpy() // 3]),
    }


def psi(ref, new):
    keys = sorted(set(ref) | set(new))
    p = np.array([ref.get(k, 0) for k in keys], "float64") + 0.5
    q = np.array([new.get(k, 0) for k in keys], "float64") + 0.5
    p, q = p / p.sum(), q / q.sum()
    return float(((q - p) * np.log(q / p)).sum())


def _share(c, k):
    return c.get(k, 0) / max(sum(c.values()), 1)


def evaluate(counts, reference):
    """counts = summed profile() of a file -> {"status": "ok" | "some" | "large" | "unknown", "checks": [...]}"""
    rows = int(counts.get("rows") or 0)
    if not reference:
        return {"status": "unknown", "rows": rows, "reason": "No training reference is installed.", "checks": []}
    if rows < MIN_ROWS:
        return {"status": "unknown", "rows": rows, "reason": f"Fewer than {MIN_ROWS} rows: too few to compare.", "checks": []}
    span = (pd.Timestamp(counts["to"]) - pd.Timestamp(counts["from"])).total_seconds() / 3600
    checks = []
    for key, label in LABELS.items():
        if key == "hour" and span < MIN_SPAN_HOURS:
            continue
        new = {str(k): int(v) for k, v in counts[key].items()}
        best, ref = min(((psi(r[key], new), r[key]) for r in reference["periods"]), key=lambda x: x[0])
        unknown = _share(new, UNKNOWN)
        level = "large" if best > PSI_LARGE or unknown >= UNKNOWN_LIMIT else "some" if best > PSI_SOME else "ok"
        # what changed most, against the training period that is closest to this file
        top = UNKNOWN if unknown >= UNKNOWN_LIMIT else max(set(new) | set(ref), key=lambda k: abs(_share(new, k) - _share(ref, k)))
        checks.append({"key": key, "label": label, "psi": round(best, 4), "level": level, "top": top,
                       "share": round(_share(new, top) * 100, 1), "training_share": round(_share(ref, top) * 100, 1)})
    levels = [c["level"] for c in checks]
    return {"status": "large" if "large" in levels else "some" if "some" in levels else "ok", "rows": rows, "checks": checks}
