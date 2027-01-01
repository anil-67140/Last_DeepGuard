# 🛡️ DeepGuard — AI-Driven Financial Forensics Platform

> Final Year Project | Iqra University, Karachi — Computer Science, Batch 2023
> Supervisor: Dr. Dure e Jabeen

A full-stack Anti-Money-Laundering (AML) detection platform. Transactions are scored by a
**PyTorch Autoencoder → XGBoost** detector (with an **Isolation Forest** anomaly signal and **SHAP**
explanations), served by a Python AI microservice, orchestrated by a Node.js API gateway and shown in a
React dashboard with an interactive transaction-network graph. An optional **Graph Neural Network** module
is included as an advanced extra.

Trained on IBM's synthetic AML dataset (`HI-Small_Trans.csv`, 5,078,345 transactions, 0.10 % laundering) with a
**time-based train / validation / test split** and **past-only features** (no information from the future).

---

## 🆕 What's new in this version

| Area | Change |
| ---- | ------ |
| **Forensic report (PDF)** | New section **"Why were these transactions flagged?"** — plain-language findings computed over *all* flagged transactions (main SHAP drivers with %, payment methods, typology and what it means, red-flag patterns, most active accounts, round-tripping pairs) plus a recommended action. New **case notes** for the 20 highest-risk transactions: why each was flagged (drivers with their real values, e.g. "payment method (ACH)"), red flags in the raw data, typology meaning and next step. Typology table explains each category; top-50 table gets a "Main drivers" column; "How to read this report" section with the exact risk bands. |
| **Report AI text** | The LLM (Groq / Ollama / OpenAI) now only writes an optional *Investigator Narrative* from the verified findings and is labelled "AI GENERATED" only when an LLM actually wrote it. Without an LLM the report is complete (rule-based). |
| **Exports** | Transaction CSV/JSON export has a new `whyFlagged` column. |
| **Roles (FR-17)** | One permission matrix (`backend-node/src/config/permissions.js`) enforced on every route. Analysts are now really read-only (raw-data export was open to them). New sign-ups get **analyst** instead of auditor. An unknown/missing role falls back to analyst. Admins always see every job. Analyst demo account added. |
| **Money trail graph (FR-9)** | Rebuilt for investigators: **"Money path" view** (only the transfers whose timing lets them carry this transaction's money) with an **"All links"** switch; **step-by-step story** of the money in time order; findings such as *"Receiver moved 99 % of it on within 1 h 16 min"*, currency conversions, repeated identical amounts, hubs, banks; **currency-correct amounts** (USD values from the dataset's own exchange rates instead of adding Rupees to Dollars); **timeline** strip; investigated transfer highlighted; account panel with **whole-file history**; collapsible side panel (`]`); trail CSV download (auditor/admin). |

---

## 📁 Project Structure

```
Last_DeepGuard/
├── notebooks/                                  # Google Colab training notebooks (already run — results are committed)
│   ├── DeepGuard_Training_Final.ipynb          # Isolation Forest + Autoencoder + XGBoost + SHAP, full metrics, figures, tables
│   └── DeepGuard_GNN_Extra_Final.ipynb         # OPTIONAL extra: Graph Neural Network (+ XGBoost reference & blend)
│
├── ai-engine/                                  # Python FastAPI — AI microservice (port 8000)
│   ├── main.py                                 # API + model registry + scoring pipeline (v2)
│   ├── features.py                             # the 47 past-only features (verbatim copy of the notebook code)
│   ├── tests/test_engine.py                    # end-to-end check against the real saved models
│   ├── requirements.txt · start.sh · .env.example
│   └── saved_models/
│       ├── deepguard_training_results/         # ← output of DeepGuard_Training_Final.ipynb
│       │   ├── models/                         #   xgboost_final.json (+ _trainval), autoencoder.pt, ae_prep.pkl,
│       │   │                                   #   isolation_forest.pkl, feature_cols.pkl, metadata.json
│       │   ├── tables/                         #   T00…T12 CSVs: metrics of every model, classification reports,
│       │   │                                   #   bootstrap CIs, operating points, SHAP importance …
│       │   ├── figures/                        #   fig01…fig17 PNGs for the report (PR/ROC, confusion matrices, SHAP …)
│       │   └── RESULTS_SUMMARY.md · metadata.json
│       └── deepguard_gnn_results/              # ← output of DeepGuard_GNN_Extra_Final.ipynb (optional)
│           ├── models/                         #   gnn_best.pt, gnn_config.json, gnn_model_def.py, gnn_edge_scaler.pkl,
│           │                                   #   gnn_account_risk.csv, cytoscape_top_alerts.json …
│           ├── tables/ · figures/ · summary.json
│
├── backend-node/                               # Node.js + Express — API gateway (port 4000)
│   ├── src/config/permissions.js               # role → permission matrix (FR-17), used by every route
│   ├── src/controllers/                        # upload (queue, chunked scoring), report (PDF), graph (money trail, account profile)
│   ├── src/services/flagReasons.js             # "why was this flagged?" — job findings + per-transaction case notes
│   ├── src/services/featureLabels.json         # plain-English names of the 56 model features (generated from the frontend copy)
│   ├── src/ (middleware, models, queue, routes, services, server.js) · scripts/create-demo-users.js · backups/
│
├── frontend/                                   # React + Vite + Tailwind (port 5173)
│   ├── src/pages/GraphPage.jsx                 # money-trail graph (Cytoscape), timeline, views
│   ├── src/components/ExplainPanel.jsx         # side panel: verdict, money path story, findings, account/flow details
│   ├── src/utils/graphModel.js                 # pure logic: currencies → USD, time order, findings, layout
│   ├── src/utils/permissions.js                # frontend copy of the permission matrix (only hides buttons)
│   └── src/ (components, pages, store, utils)
│
├── supabase/001_profiles.sql                   # profiles table = single source of truth for roles
│
├── start-all.sh · SETUP_GUIDE.md · README.md · logs/
```

---

## 🧠 How detection works

```
uploaded CSV/XLSX ──► Node gateway (sorts by time, sends 20 000-row chunks with one job id)
                              │
                              ▼
                   AI Engine (FastAPI)
   ┌─────────────────────────────────────────────────────────────────────────────┐
   │ 1. 47 past-only behavioural features  (sender/receiver history, 1 h / 24 h   │
   │    activity windows, pass-through patterns …)   → features.py               │
   │ 2. Autoencoder (PyTorch, trained on NORMAL rows only) → reconstruction error │
   │    + 8-d code  = 9 extra features                                           │
   │ 3. XGBoost (56 features) → fraud probability  ◄── THE decision model         │
   │    flagged when probability ≥ 0.481 (best-F1 threshold, tuned on validation)│
   │ 4. SHAP (exact TreeSHAP) → which features pushed this transaction up/down    │
   │ Also reported per transaction: Isolation Forest + Autoencoder anomaly scores │
   │ Optional: GNN score from the account graph of the uploaded file              │
   └─────────────────────────────────────────────────────────────────────────────┘
```

**Account history across chunks.** The features need each account's *earlier* transactions. The gateway sends a job in
time-ordered chunks with the same `job_id`; the engine keeps a rolling per-job history (last 200 000 rows, `CONTEXT_ROWS`)
and computes every chunk on *history + chunk*. `tests/test_engine.py` proves that chunked scoring gives **exactly** the same
scores as scoring the whole file at once (max difference 0.0).

---

## 📊 Model Results (real, from the committed training outputs)

Held-out **test period** (the last 20 % of time): 1,015,669 transactions, 1,797 laundering (0.177 %).
Thresholds and the final model were chosen on the validation period only; the test set was used once.

| Model                    | Precision | Recall | F1         | Avg. Precision | ROC-AUC | MCC    |
| ------------------------ | --------- | ------ | ---------- | -------------- | ------- | ------ |
| Isolation Forest (alone) | 0.003     | 0.750  | 0.006      | 0.003          | 0.673   | 0.026  |
| Autoencoder (alone)      | 0.026     | 0.209  | 0.047      | 0.016          | 0.881   | 0.070  |
| Isolation Forest + AE (unsupervised) | 0.005 | 0.663 | 0.011   | 0.004          | 0.792   | 0.045  |
| XGBoost (base, 47 features) | 0.895  | 0.622  | 0.734      | 0.741          | 0.992   | 0.746  |
| **XGBoost + Autoencoder (FINAL)** | **0.865** | **0.641** | **0.736** | **0.744** | **0.992** | **0.744** |
| XGBoost + Isolation Forest | 0.869   | 0.637  | 0.735      | 0.743          | 0.992   | 0.744  |
| XGBoost + AE + IF        | 0.844     | 0.650  | 0.734      | 0.742          | 0.992   | 0.740  |

**Final model — XGBoost + Autoencoder** (56 features, threshold 0.4811): accuracy 99.92 %, balanced accuracy 0.820,
specificity 0.9998, F2 0.676, Cohen's κ 0.736, Brier 0.0007. Confusion matrix: **TP 1,152 · FP 180 · FN 645 · TN 1,013,692**
(1,332 alerts in ~1 M transactions). Bootstrap 95 % CI: AP [0.729, 0.769], F1 [0.717, 0.755].
Refit on train + validation (reported separately, same threshold): precision 0.897, recall 0.658, F1 0.759, AP 0.757.

Operating points of the final model (thresholds from validation): best-F1 0.481 → P 0.865 / R 0.641 · precision ≥ 0.90 →
P 0.894 / R 0.631 · recall ≥ 0.80 → P 0.177 / R 0.869 (8,800 alerts) · recall ≥ 0.90 → P 0.043 / R 0.929 (39,289 alerts).

**How to read this (say this in your viva):**

- Only 1 in ~560 test transactions is laundering, so **accuracy is meaningless** (a model that flags nothing gets 99.8 %).
  Judge **average precision, ROC-AUC, precision, recall, F1, MCC**. An F1 of 0.74 at this imbalance, with about 86 % of alerts
  being real laundering, is a strong result; an F1 above 0.88 is not reachable on this dataset without leaking future data.
- **XGBoost does the heavy lifting.** The unsupervised models (Isolation Forest, Autoencoder) are weak on their own — they
  never see labels. Adding the Autoencoder features to XGBoost gives AP +0.003 and Isolation Forest +0.002; both differences
  are **inside the bootstrap confidence intervals**, i.e. not statistically significant. They are kept because the project
  proposal specifies them, they provide an unsupervised "unusual behaviour" signal for the UI, and they cost nothing.
- The Autoencoder's reconstruction error of *normal* rows is higher on later data (training log: train ≈ 0.084 vs validation ≈ 0.105):
  normal behaviour drifts over time (concept drift). See `figures/fig02_autoencoder_error_drift.png` and `figures/fig01_autoencoder_training_loss.png`.

All figures (`fig01…fig17`) and tables (`T00…T12`) are in `ai-engine/saved_models/deepguard_training_results/`.

---

## 🕸️ Optional extra — Graph Neural Network

`notebooks/DeepGuard_GNN_Extra_Final.ipynb` trains an edge-aware GNN (reverse message passing, port numbering,
GINE-style layers, mean aggregation + LayerNorm) on three temporal graphs (train / train+val / all edges — labels of
validation/test are never used), and compares it with XGBoost on the same split:

| Model (test period)               | Precision | Recall | F1    | Avg. Precision | ROC-AUC |
| --------------------------------- | --------- | ------ | ----- | -------------- | ------- |
| XGBoost (reference)               | 0.895     | 0.622  | 0.734 | 0.741          | 0.992   |
| GNN (edge features only)          | 0.658     | 0.395  | 0.494 | 0.463          | 0.970   |
| GNN + behavioural features        | 0.742     | 0.644  | 0.690 | 0.688          | 0.993   |
| Blend (0.7 XGBoost + 0.3 GNN)     | 0.903     | 0.620  | 0.735 | 0.749          | 0.993   |

The GNN alone is **below** XGBoost; the blend's gain (AP 0.749 vs 0.741) lies inside the confidence intervals. Its value is
the *network view*: `gnn_account_risk.csv` (a risk score per account) and `cytoscape_top_alerts.json` (the highest-risk
transactions as Cytoscape elements) complement the `$graphLookup` graph visualiser.

**Important:** a GNN scores a whole period graph at once (structure and features — never labels), so it can see transactions
that happen *after* the one being scored. It is therefore a **batch / investigation module, not the real-time scorer**.
In the app it is optional: Upload page → "Also score with the Graph Neural Network", `POST /analyze/gnn`,
`GET /models/gnn/status`, Admin → AI Models. It is a custom PyTorch model — **no `torch_geometric` is required**. Its
threshold (0.977) was tuned on the full 5 M-edge graph, so on a small upload the graph is sparse and scores are less reliable.

---

## 🔎 Investigating a transaction — the money trail

Open a job's results (Analysis page), click a transaction → **Trace network graph** (or the graph icon in its row).

**What you see**

| On screen | Meaning |
| --------- | ------- |
| Columns | *Money in* (left) → **origin account** (the sender of the investigated transfer) → *Money out* (right), one column per hop |
| Colour of a circle / line | Highest risk it touches: grey Low, yellow Medium, orange High, red Critical |
| Size / thickness | How much money moved, compared in **USD** (amounts in other currencies are converted with the dataset's own exchange rates, e.g. 73.44 INR = 1 USD) |
| Blue glow | The transfer being investigated |
| Violet / diamond | Accounts that link back to the origin (solid violet = a real round trip in time order) |
| Faded, dotted | Not on this money's path — the timing makes it impossible for that transfer to carry this money (it happened before, after the money had left, or it is the origin's other payment) |
| Labels on lines | The amount in its own currency (`13.7K USD`, `×3 347.0K INR` = three transfers) |

**How to work through a case**

1. Keep the default **Money path** view. It shows only what funded the origin just before and where the money went after.
2. Read **"The money's path, step by step"** in the side panel, for example:
   *same minute — 80C93DF00 converts 289.9K MXN into USD (arrives as 13.7K USD) → investigated transfer — 80C93DF00 sends 13.7K USD to 8113EEDB0 → 1 h 16 min later — 8113EEDB0 converts 13.6K USD into INR.*
   Click a step to see it on the graph.
3. Read **"What the trail shows"**: the findings, most serious first. Click one to light up the accounts that prove it.
   Findings include: money moved on within hours (mule / pass-through), round trips in time order, currency conversions,
   identical amounts repeated (structuring), fan-out / fan-in, hubs, number of banks, Bitcoin, other high-risk accounts.
4. Click an **account** for its path from the origin, what it sent/received in this trail, and its **history across the whole
   file** (transactions, % flagged, counterparties, active period, typologies). Click a **line** for each transfer, its
   currency conversion and how long before/after the investigated transfer it happened.
5. Switch to **All links** to see the wider network, use **Hops** (1–5) and **Money in / out** to widen or narrow it, and the
   **timeline** (bottom) to see the order of events. Download the picture (PNG) or, as auditor/admin, the trail (CSV).

The side panel can be collapsed with its button or the `]` key (the left sidebar uses `[`).

---

## 📄 The forensic report (PDF)

Reports → **PDF report** (auditor/admin). Sections:

1. **Executive summary** — totals and an overall risk rating (HIGH when there are Critical alerts or ≥ 5 % flagged).
2. **Why were these transactions flagged?** — findings over *all* flagged transactions (not only the top 100) and a recommended action.
3. **Investigator narrative** — only when an LLM is configured; written from section 2 and marked "AI GENERATED".
4. **Fraud typologies** — count, share and what each category means.
5. **Main risk drivers (SHAP)** — how often each feature pushed the risk up, with a plain-English description.
6. **Case notes** — the 20 highest-risk transactions (`REPORT_CASE_NOTES`, 1–100): why flagged, ▲ factors that raised and ▼ factors that lowered the risk, red flags in the raw data, typology meaning, next step.
7. **Top flagged transactions**, **connected accounts** and two-way flows, **how to read this report** (risk bands with the real threshold).
8. **Evidence integrity** — SHA-256 hash + server HMAC signature, checkable with `GET /api/reports/verify/:jobId` (FR-11).

The threshold printed is the one the file was analysed with; for older jobs without it, only if it still matches their results.

---

## 🚀 Quick Start

Full instructions (Supabase, MongoDB, free LLM options for report text) are in **[SETUP_GUIDE.md](./SETUP_GUIDE.md)**.

### Option A — Docker (one command)

Needs Docker Desktop. Fill `backend-node/.env` (at least `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`) and `frontend/.env`
(`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) from their `.env.example` files, then:

```bash
docker compose up --build
```

Open http://localhost:5173. MongoDB, Redis (persistent upload queue), the AI engine, the API gateway and the web app all
start together; database addresses in `docker-compose.yml` override the ones in `.env`. Data, backups and reports live
in Docker volumes, so they survive restarts. The trained models in `ai-engine/saved_models/` are mounted into the engine.

### Option B — run each service yourself

```bash
# 1. AI Engine  (Python 3.12+; trained models are already in ai-engine/saved_models/)
cd ai-engine
python -m venv venv && source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -r requirements.txt                           # Windows CPU torch: see the note inside requirements.txt
uvicorn main:app --reload --port 8000
#   http://localhost:8000/health  →  "demo_mode": false   means the real models are active
python tests/test_engine.py                               # optional: end-to-end self-test against the real models

# 2. Node backend (MongoDB must be running)
cd backend-node && cp .env.example .env && npm install && npm run dev

# 3. React frontend
cd frontend && cp .env.example .env && npm install && npm run dev
```

**Retraining (optional).** Open a notebook in Google Colab with a **T4 GPU + High-RAM** runtime and *Run all*
(`DeepGuard_Training_Final.ipynb` ≈ 40–55 min; the GNN notebook has a `QUICK_TEST` switch — try `True` first, ≈ 2 min).
Both download `HI-Small_Trans.csv` from Kaggle ([dataset](https://www.kaggle.com/datasets/ealtman2019/ibm-transactions-for-anti-money-laundering-aml);
the 476 MB CSV is `.gitignore`d). Unzip the results into `ai-engine/saved_models/` using the folder names shown above.

**Upgrading an existing installation to this version**

1. Run `supabase/001_profiles.sql` again in the Supabase SQL editor (safe to re-run): new accounts now default to `analyst`.
   Existing users keep their role.
2. `cd backend-node && node scripts/create-demo-users.js` — adds `analyst@deepguard.demo` next to the admin and auditor demo accounts.
3. Restart the Node backend (new routes: `GET /api/graph/account/:account`).
4. Optional `.env` settings: `REPORT_CASE_NOTES` (default 20), `OPENAI_MODEL` (default `gpt-4o-mini`).

---

## 🔎 Investigation workflow (beyond the 20 FRs)

Detection is only half of AML work; the other half is people checking alerts. DeepGuard covers that too:

| Feature | What it does | Where |
| --- | --- | --- |
| **Cases** | One queue of every flagged transaction from every analysis, highest risk first. Admins and auditors take a case, escalate it, add notes, assign it to a colleague and close it as *confirmed fraud* or *false alarm* (also in bulk); analysts follow cases read-only. Sidebar badge shows how many alerts are waiting. Permissions `cases:view` / `cases:work` in `config/permissions.js`; auditors only see alerts from their own uploads. | `routes/case.routes.js`, `services/case.service.js`, `CasesPage.jsx`, `CaseReview.jsx` |
| **Review inside the explanation** | The SHAP panel on the analysis page has an *Investigation* block, so an alert can be judged right where its explanation is. | `TxExplainPanel.jsx` |
| **Investigator feedback** | Verdicts measure the model's precision on real work and show it next to the test-set precision (by risk band and typology). They export as labelled CSV (`model score`, `verdict`, `label`) to retrain the model: a human-in-the-loop loop. | `GET /api/cases/summary`, `/api/cases/labels/export`, `InvestigatorFeedback.jsx` |
| **SAR draft** | One click builds a Suspicious Activity Report draft from the stored evidence: subjects, transaction, SHAP reasons in plain English, related flagged transfers, investigation notes. Copy or download. | `GET /api/cases/:jobId/:txId/sar` |
| **Account profile** | Everything about one account: money in/out, counterparties, daily activity with flagged days, average SHAP reasons, pass-through (mule) warning, its cases and the analyses it appears in. | `routes/account.routes.js`, `AccountPage.jsx` |

All case actions are written to the audit log and included in backups. The alert queue uses a *partial* MongoDB index
(only flagged rows), so it stays fast on millions of transactions without slowing uploads.

---

## 🚦 Alert triage: from thousands of alerts to a list a team can finish

A bank does not fail a fraud system because the model is weak; it fails it when the alerts cannot be worked. On
the test period the model raises ~1,300 alerts at its validated threshold (0.481, 86% precision). Lowering the threshold
to catch more fraud multiplies the alerts (80% recall → ~8,800 alerts, 7,200 of them false). So **the threshold stays where
it was validated**, and the alerts are ranked and grouped instead:

| Step | What happens | Where |
| --- | --- | --- |
| **1. Priority** | Every alert gets **P1 Escalate** (score ≥ escalate score, default 90, or the model and two AML rules agree), **P2 Review** (other model alerts, plus Medium-score transfers backed by an AML rule, plus every transfer in a cycle) or **P3 Monitor** (Medium, no rule; not queued). The model's own score and decision are never changed. | `config/triage.js`, `services/triage.service.js` |
| **2. AML scenario rules** | Six rules a regulator recognises run on every analysis right after scoring: *fan-out*, *fan-in*, *structuring* (payments just under the reporting limit), *round trip* (A→B→A), *cycle* (A→B→C→…→A through 3–12 accounts within 96 h, each amount within 20% of the one before in USD; `services/cycles.js`) and *pass-through* (out ≈ in). Measured on all 5 million HI-Small transfers, the cycle rule finds 34 of the 40 labelled cycles of 3+ accounts and 98% of the 230 transfers it marks are laundering (its settings were chosen on the same data). Each rule hit is stored on the transaction, shown as a chip and written into the SAR draft. 300,000 rows: ~7 s. | `runTriage()` |
| **3. Today's worklist** | The team's daily capacity (default 50) decides how many alerts are handed out: every P1, then the best P2 up to capacity minus the cases closed today. The rest is counted as backlog, never dropped. The page shows the cut-off score capacity sets today. | `GET /api/cases/worklist`, Cases → *Today's worklist* |
| **4. By account** | One row per sender account with open alerts (alerts, highest score, amount, receivers, rules). Open an account, *Select all*, and close all its alerts in one decision: an analyst investigates customers, not single transfers. | `GET /api/cases/accounts`, Cases → *By account* |
| **Expected loss order** | *Largest expected loss first* sorts any queue by amount in USD × risk score (the US Dollar value stored with each transfer, see *Multi-currency* below), so the most money at risk is checked first. In the worklist every P1 stays included. | `sort=loss` on `/api/cases`, `/api/cases/worklist` |
| **Risky accounts** | Every account that sent or received an alert, ranked by an account score: 70% riskiest transfer, 20% share of transfers flagged, +5 for more than one, +10 when fraud is confirmed. Same number as on the account profile. No extra model. | `GET /api/accounts`, `services/accountRisk.service.js`, page *Risky accounts* |
| **Same data uploaded twice** | A file with the same content as an earlier one (whatever its name; SHA-256) is noticed before the analysis: the page asks whether to open the earlier result or run it again (`allowDuplicate=true`). Auditors are only told about their own uploads. On *Risky accounts* and the account profile a transfer that is in several uploads counts once; equal rows inside one file all count. | `upload.controller.js`, `services/distinctTransfers.js`, `UploadPage.jsx` |
| **5. Suppressions** | A vetted, legitimate pattern (payroll, known supplier) can be kept out of the queue for up to 180 days, with a reason. A suppression never hides a P1 alert. | `/api/triage/suppressions`, Admin → *Alert triage* |
| **6. Governance** | Triage settings need a reason (audit log). Changing the shared model threshold/weights needs a written reason and is kept in a change history with old and new values. | `PUT /api/triage/settings`, `PATCH /api/admin/model-config`, `GET /api/admin/model-config/history` |
| **7. Feedback** | Verdicts are reported per priority and per rule, so the team sees whether P1 really is more often fraud and which rules earn their alerts; the labels export includes priority and rules for retraining. | `GET /api/cases/summary`, Model performance |

Each organization has its own triage settings and suppressions. After changing them, *Re-apply to earlier analyses*
recomputes rules and priorities for the organization's earlier analyses. The queue uses its own partial index
(`triage_queue`, only P1/P2 rows), so the worklist answers in milliseconds on hundreds of thousands of rows.
End-to-end test: `node tests/e2e/triage.js` (a file with one textbook case of every rule, plus capacity, suppression,
permissions, isolation between organizations and re-apply checks).

Not done yet, and why: **segment-specific thresholds** (per customer type or channel) need labelled data per segment,
which the investigator verdicts start to collect; **retraining** from the exported labels is a manual step.

---

## 📋 FYP Functional Requirements — Coverage

Mapped against the 20 functional requirements of Activity #3.

| #     | Requirement                 | Status  | Where                                                                                               |
| ----- | --------------------------- | ------- | --------------------------------------------------------------------------------------------------- |
| FR-1  | User Login                  | ✅ Done | `backend-node/src/routes/auth.routes.js`, Supabase Auth                                             |
| FR-2  | Admin Login                 | ✅ Done | Same login route; role from the Supabase `profiles` table                                           |
| FR-3  | Session Management          | ✅ Done | Supabase session + JWT, `App.jsx`                                                                   |
| FR-4  | Logout                      | ✅ Done | `auth.routes.js` `/logout`, `Layout.jsx`                                                            |
| FR-5  | Display Dashboard           | ✅ Done | `dashboard.routes.js`, `DashboardPage.jsx`                                                          |
| FR-6  | Upload Transaction File     | ✅ Done | `upload.controller.js` (CSV/XLSX, 100 MB limit)                                                     |
| FR-7  | Run Anomaly Detection       | ✅ Done | `ai-engine/main.py` — Autoencoder + XGBoost (+ Isolation Forest signal, optional GNN)               |
| FR-8  | View Anomaly Results        | ✅ Done | `analysis.routes.js`, `AnalysisPage.jsx` (filter/search/sort/paginate)                              |
| FR-9  | Network Graph Visualization | ✅ Done | `graph.controller.js` (`$graphLookup`, account profile), `GraphPage.jsx` + `graphModel.js` (money path, timeline, findings) |
| FR-10 | SHAP Explainability         | ✅ Done | `shap_for_rows()` in `main.py` (exact TreeSHAP), SHAP bars in `AnalysisPage.jsx`, drivers + case notes in the PDF (`flagReasons.js`) |
| FR-11 | Generate Forensic Report    | ✅ Done | `report.controller.js` (Puppeteer PDF, "why flagged" findings, case notes, optional LLM narrative, signed hash) |
| FR-12 | View Performance Analytics  | ✅ Done | `GET /dashboard/performance` → `PerformancePage.jsx` (real model metrics, operating points, system stats) |
| FR-13 | Manage Users                | ✅ Done | `admin.routes.js` `/users*`, Users tab in `AdminPage.jsx`                                           |
| FR-14 | Manage AI Models            | ✅ Done | `GET/PATCH /models/config` in `main.py`, AI Models tab (threshold + weights, persisted to `engine_config.json`) |
| FR-15 | View System Logs            | ✅ Done | `/admin/logs`, System Logs tab (reuses the `Job` collection)                                        |
| FR-16 | Export Data                 | ✅ Done | `/analysis/job/:jobId/export` (with `whyFlagged`), CSV/JSON buttons, trail CSV on the graph page    |
| FR-17 | Role-Based Access Control   | ✅ Done | Permission matrix in `backend-node/src/config/permissions.js` (see below), `ProtectedRoute`         |
| FR-18 | Bulk Processing Queue       | ✅ Done | `src/queue/uploadQueue.js` — Redis/Bull when `REDIS_URL` is reachable, otherwise in-process queue   |
| FR-19 | Alert Notifications         | ✅ Done | Socket.IO in-dashboard + e-mail (`email.service.js`)                                                |
| FR-20 | Data Backup and Recovery    | ✅ Done | `backup.service.js` — daily backup, 30-day retention, integrity-checked restore                     |

---

### Roles and permissions (FR-17)

| What                                                        | Admin | Auditor | Analyst |
| ----------------------------------------------------------- | :---: | :-----: | :-----: |
| Dashboard, analysis results, network graph, model metrics   |  ✅   |   ✅    |   ✅    |
| Verify a report's evidence hash                             |  ✅   |   ✅    |   ✅    |
| Upload a file for analysis                                  |  ✅   |   ✅    |   ❌    |
| Generate / download the PDF forensic report                 |  ✅   |   ✅    |   ❌    |
| Export raw data (CSV / JSON), incl. money-trail CSV         |  ✅   |   ✅    |   ❌    |
| See every file of the organization (an auditor sees only their own uploads) |  ✅   |   ❌    |   ✅    |
| Admin panel: the organization's users & roles, logs, audit, queue |  ✅  |   ❌    |   ❌    |
| Set the organization's own alert threshold, costs and model weights |  ✅   |   ❌    |   ❌    |
| View the AI model settings                                  |  ✅   |   ❌    |   ❌    |

**Organizations.** Every role above applies inside one organization, and every analysis, transaction, case, report and
log belongs to exactly one organization: members of another organization cannot see or open it (the backend returns 404).
A **platform superadmin** (`SUPERADMIN_EMAILS` or `node scripts/superadmin.js <email>`) manages organizations from the
Organizations page (`/platform`, `routes/platform.routes.js`, `services/org.service.js`): create one with its first
admin, add members, suspend, delete, and choose other superadmins. Only a superadmin changes the shared AI model
settings and runs backups. **View work** on the Organizations page shows one organization's files with results, its people
and what each of them did (`services/orgActivity.service.js`); from there the superadmin can open that organization's
dashboard, analyses and cases read-only, and download the PDF reports (an existing evidence seal is never replaced). Only one organization is open at a time, so data is never mixed, and each visit
is written to the platform audit trail (`org_viewed`). Existing data and accounts
are moved into a *Default organization* on the first start. The login page has no Register option: admins create accounts for their members. An account without an organization sees nothing
until an admin adds them. `tests/e2e/orgs.js` checks the isolation. Upload, report generation, exports and every admin action are written to the audit log (Admin panel → *Audit log*, `GET /api/admin/audit`, admin only; filters by person, action and date).
The backend enforces this table on every route; the frontend copy (`frontend/src/utils/permissions.js`) only hides buttons.

**Threshold by cost.** Admin panel → AI Models: enter what checking one alert costs and what a missed fraud costs. The page
suggests the threshold with the lowest total cost, using the saved test-period results. Each organization's admin sets
their own threshold, costs and model weights (`services/orgModel.service.js`); a change applies to files that organization analyses from
then on and is stored with each analysis. Organizations without their own use the platform defaults, set by a superadmin.

**Drift warning.** Every uploaded file is compared with the training data (amounts, payment methods, currencies, time of
day; `ai-engine/drift.py`). If it differs strongly, the analysis page, the upload list and the PDF report say that the
results may be less reliable. After retraining, rebuild the reference with `python scripts/build_drift_reference.py <csv>`.

## 🧰 Tech Stack

| Layer     | Technology                                                                         |
| --------- | ---------------------------------------------------------------------------------- |
| Frontend  | React, Vite, Tailwind CSS, Redux, Cytoscape.js, Recharts                           |
| Backend   | Node.js, Express, Socket.IO, Puppeteer, Mongoose                                   |
| AI Engine | Python, FastAPI, PyTorch (Autoencoder, GNN), XGBoost, scikit-learn (Isolation Forest), SHAP (native TreeSHAP) |
| Database  | MongoDB (`$graphLookup`), Supabase (auth)                                          |
| Report AI | Groq (free) / Ollama (local) / OpenAI (optional)                                   |
| Ops       | Docker Compose (MongoDB, Redis, engine, gateway, nginx web app), GitHub Actions CI |

---

## 💱 Multi-currency: payments sent and received in any currency

Banks send and receive money across borders, so a file can hold payments in any currency. The AI model stays exactly
as it was trained (no retraining): it knows the 15 currencies of the IBM data. DeepGuard handles the rest around it.

| What | How | Where |
| --- | --- | --- |
| **Currency list** | 88 currencies (ISO code, name, common spellings such as *Rs*, *Pakistani Rupee*, *UAE Dirham*) with approximate 2025 reference rates to the US Dollar. *Rupee* alone means the Indian Rupee, as in the training data. No internet service is used. | `config/currencies.js` |
| **Every amount keeps its original value** | The amount and currency of the file are stored and shown as they are. Each transfer also gets `amountPaidUsd` / `amountReceivedUsd` at the rates of the day it was analysed, so later rate changes do not rewrite earlier results. | `upload.controller.js`, `services/currency.service.js` |
| **Scoring** | Currencies the model knows go to it unchanged. Any other known currency (PKR, AED, BDT, …) is sent to the model as its US Dollar value, labelled US Dollar. A currency nobody knows keeps its value and is reported. | `converter().modelRow()` |
| **AML rules across currencies** | Structuring and pass-through compare the US Dollar values, so 10,000 EUR in and 10,700 USD out is a pass-through. Their limits are written in the organization's **base currency** (a PKR bank writes its limit in PKR). | `services/triage.service.js` |
| **Totals** | Expected loss, risky accounts, the dashboard's flagged amount and the money-trail graph use the stored US Dollar values. | `services/money.js`, `graphModel.js` |
| **Per organization (bank)** | Admin → *Currencies*: base currency, the rate of any currency, and the bank's own currencies (code, name, rate). A change needs a reason and is in the audit log with old and new rates. Only admins may change it; each bank has its own settings. | `GET/PUT /api/currency`, `CurrencyTab.jsx` |
| **Told on screen** | The analysis and upload pages say which currencies were converted for scoring (with the rate used) and which were unknown; the PDF report says the same. | `CurrencyNotice` in `components/ui.jsx`, `report.controller.js` |

The rates are reference values, not live market rates: an admin should set the bank's own rates before real use. Earlier
analyses got their US Dollar values once at start-up (migration `currency_usd_v1`). Tests: `node tests/e2e/currency.js`
and `tests/unit/currency.test.mjs`.

---

## ✅ What was verified in this version (and what was not)

Checked by running the code against the **real committed model files**:

- AI Engine boots with the real models (`demo_mode: false`, GNN loaded); `/health`, `/analyze/batch`, `/analyze/single`,
  `/analyze/gnn`, `/models/info`, `/models/config` (GET/PATCH) respond correctly, incl. malformed input.
- **Feature parity:** the engine's 47 features equal the training notebook's (max difference 0.0).
- **Chunk/context correctness:** 3 × 1,000-row chunks with a job id score identically to one 3,000-row batch (difference 0.0);
  without the job context they differ by up to 85 points — which is why the gateway sends one job id in time order.
- The notebooks themselves verify the features against brute-force loops (`T01_feature_bruteforce_check.csv`) and the GNN's
  stand-alone reload (difference < 1e-6).
- `npm run build` (Vite) succeeds for the frontend; syntax checks pass for every changed Node file (`node --check`); `sortByTimestamp` unit-tested.
- **This version:** the permission matrix and its middleware were unit-tested (analyst → 403 on export / report, unknown
  permission → 500). The new report was rendered to PDF with Puppeteer from a real 1,015,669-row job in MongoDB (80 flagged)
  and checked page by page. The money-trail model was run on a real trail (27 transfers, 6 currencies) and the graph page was
  rendered in headless Chrome in light and dark themes with that data. The dataset exchange rates were measured from its
  USD → X conversions (they vary by < 1 %).

**Automated tests.** `tests/e2e/smoke.js` starts from an empty database and checks the whole flow over HTTP: roles,
upload → queue → scoring, SHAP on flagged rows, exports, PDF report + verification, dashboard, cases (take, verdict,
bulk, feedback precision), SAR draft, verdict export, account profile, backup and restore. GitHub Actions runs it on
every push (`.github/workflows/ci.yml`) with the real trained models and a local Supabase stand-in
(`tests/e2e/fake-supabase.js`), and also checks that the web app and Docker images build.

**Not verified automatically:** sign-in against a real Supabase project (the tests use a local stand-in), LLM report
text and e-mail delivery (need live credentials), and the accuracy of the model on files that are not from the IBM AML data.

---

## ⚠️ Known Limitations (state these plainly in your report)

1. **The detector needs account history.** `/analyze/single` scores one transaction with no history, so the behavioural
   features are empty and the result is unreliable (the response says so). Upload files for real analysis. History is kept for
   the last 200 000 rows of a job; accounts older than that lose some history.
2. **Trained on one synthetic world.** The model is specific to `HI-Small_Trans.csv`; other IBM files (`LI-*`, `HI-Medium`)
   have different accounts/patterns. Uploaded files must use the IBM column layout. Currencies outside the model's 15 are
   scored as their US Dollar value (see *Multi-currency*); a currency that is not in the list at all, and unknown payment
   formats, are treated as missing values.
3. **Imbalance and drift.** Fraud is 0.1–0.18 %; precision/recall at the chosen threshold are 0.87 / 0.64. Lowering the
   threshold raises recall at the cost of many more alerts (see operating points). Behaviour drifts over time, so periodic
   retraining would be needed in production.
4. **Isolation Forest and the Autoencoder add little** on top of XGBoost on this data (differences are within the confidence
   intervals); the Isolation Forest / Autoencoder numbers in the UI are *display scores* on a 0–100 scale (Autoencoder:
   relative reconstruction error; Isolation Forest: scikit-learn's own anomaly score with 0.5 as the boundary) and are not
   part of the default decision.
5. **GNN is batch-mode and optional** (it sees the whole graph of a period, including later transactions) and is below XGBoost
   on its own.
6. **`/models/config` has no auth inside the AI Engine** — it is protected only by the Node gateway's `requireAdmin`. Do not
   expose port 8000 to the internet.
7. **In-process queue mode** (no `REDIS_URL`) loses queued-but-not-started jobs on restart.
8. **"Money path" shows what *can* have carried the money, not proof that it did.** Money is interchangeable: a transfer
   that happens after the funds arrived may be paid from other funds. The time-order logic removes transfers that are
   *impossible*, which is what makes the picture readable; the investigator still decides.
9. **USD values use fixed exchange rates** measured from the IBM dataset. They are only for comparing and sizing; the
   original currency is always shown next to them. A new currency without a rate is shown but not converted.
10. **The money trail is limited to 800 transfers** around the origin (nearest and riskiest first) to keep the browser
    responsive; the page says when it was cut.
11. **The money-trail CSV is built in the browser**, so unlike the server exports it is not written to the audit log.

---

_DeepGuard — Iqra University CS Batch 2023 | Supervised by Dr. Dure e Jabeen_
