"""
Builds drift_reference.json: what the training period of the models looks like (see drift.py). Run it again after retraining:

    cd ai-engine && python scripts/build_drift_reference.py path/to/HI-Small_Trans.csv

Only the first 60 % of the rows by time are used, the same training period as in DeepGuard_Training_Final.ipynb. A random
sample of the full file works too, because its first 60 % covers the same period.
"""
import json
import os
import sys

import pandas as pd

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, ROOT)
import drift  # noqa: E402
import features as FE  # noqa: E402

OUT = os.path.join(ROOT, "saved_models", "deepguard_training_results", "drift_reference.json")
COLS = ["Timestamp", "From_Bank", "Sender", "To_Bank", "Receiver", "Amount_Received", "Receiving_Currency", "Amount_Paid",
        "Payment_Currency", "Payment_Format", "Is_Laundering"]


def main(path):
    df = pd.read_csv(path, header=0, names=COLS, usecols=["Timestamp", "Amount_Paid", "Payment_Currency", "Payment_Format"])
    df["Timestamp"] = pd.to_datetime(df["Timestamp"], format="%Y/%m/%d %H:%M")
    total = len(df)
    df = df.sort_values("Timestamp", kind="stable").iloc[: int(total * 0.6)]
    df["Payment_Currency"] = df["Payment_Currency"].map(FE.normalize_currency)
    df["Payment_Format"] = df["Payment_Format"].map(FE.normalize_format)
    periods = [{"name": "whole training period", **drift.profile(df)}]
    for day, g in df.groupby(df["Timestamp"].dt.date):
        span = (g["Timestamp"].max() - g["Timestamp"].min()).total_seconds() / 3600
        if len(g) >= 5000 and span >= drift.MIN_SPAN_HOURS:      # complete days only
            periods.append({"name": str(day), **drift.profile(g)})
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"source": os.path.basename(path), "rows_in_file": total, "periods": periods}, f, indent=1, ensure_ascii=False)
    print(f"{len(df):,} training rows, {len(periods)} periods -> {os.path.normpath(OUT)}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
