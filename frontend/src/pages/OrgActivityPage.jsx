import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import toast from "react-hot-toast";
import { ArrowLeft, Download, Eye, Loader2 } from "lucide-react";
import { platformAPI, reportAPI, openOrgView, saveBlob } from "../utils/api";
import { PageHeader, LoadError, MiniStat, Segmented, SkeletonStats, SkeletonTable, timeAgo, nf } from "../components/ui";
import { StatusChip } from "./PlatformPage";
import { scoreText } from "../utils/costThreshold";

/** One organization's work, for the superadmin: files with results, people, and what was done. Never two at once. */
const ACTIONS = {
  file_upload: "Uploaded a file",
  report_generated: "Made a PDF report",
  report_verified: "Verified a report",
  data_exported: "Exported data",
  user_created: "Added a user",
  user_role_changed: "Changed a user's role",
  user_deleted: "Removed a user",
  case_updated: "Updated a case",
  case_bulk_updated: "Updated several cases",
  sar_drafted: "Drafted a SAR",
  labels_exported: "Exported case decisions",
  threshold_changed: "Changed the alert threshold",
  weights_changed: "Changed the model weights",
  triage_settings_changed: "Changed the alert triage settings",
  triage_reapplied: "Re-applied the alert triage",
  suppression_added: "Suppressed an account's alerts",
  suppression_removed: "Removed a suppression",
};
const weightsText = (w) =>
  w === "platform"
    ? "platform default"
    : w &&
      Object.entries(w)
        .filter(([, v]) => v > 0)
        .map(([k, v]) => `${k.replace(/_/g, " ")} ${Math.round(v * 100)}%`)
        .join(", ");
const JOB_TONE = { completed: "text-emerald-300", failed: "text-red-300" };
const ago = (d) => (d ? timeAgo(d) : "—");

function Table({ head, empty, children }) {
  if (!children.length) return <p className="p-5 text-sm text-slate-500">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-slate-700 text-left text-xs text-slate-400">
            {head.map(([label, right]) => (
              <th key={label} className={`px-4 py-2.5 font-semibold ${right ? "text-right" : ""}`}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
const Row = ({ children }) => <tr className="border-b border-slate-800">{children}</tr>;
const Td = ({ right, strong, children }) => (
  <td className={`px-4 py-3 ${right ? "text-right tabular-nums" : ""} ${strong ? "text-slate-100 font-medium" : "text-slate-300"}`}>{children}</td>
);

export default function OrgActivityPage() {
  const { orgId } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState("files");
  const [making, setMaking] = useState({}); // jobId -> its PDF is being made

  const downloadPdf = async (f) => {
    setMaking((m) => ({ ...m, [f.jobId]: true }));
    try {
      const res = await reportAPI.generateReport(f.jobId, orgId);
      saveBlob(new Blob([res.data], { type: "application/pdf" }), `DeepGuard_Report_${f.jobId}.pdf`);
      toast.success("PDF report downloaded");
    } catch (e) {
      toast.error("Could not make the report: " + e.message);
    } finally {
      setMaking((m) => ({ ...m, [f.jobId]: false }));
    }
  };

  const load = useCallback(() => {
    let live = true;
    setData(null);
    setError(null);
    platformAPI
      .activity(orgId)
      .then((r) => live && setData(r.data))
      .catch((e) => live && setError(e));
    return () => {
      live = false; // a late answer for the previous organization is dropped
    };
  }, [orgId]);
  useEffect(() => load(), [load]);

  const org = data?.organization;
  return (
    <div className="page">
      <Link to="/platform" className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white">
        <ArrowLeft className="w-3.5 h-3.5" /> All organizations
      </Link>
      <PageHeader
        eyebrow="Organization"
        title={org?.name || (error ? "Organization" : "Loading…")}
        sub="Only this organization's people, files and results. You can look at everything but not change it."
        actions={
          org && (
            <>
              <StatusChip status={org.status} />
              <button type="button" className="btn-primary flex items-center gap-2" onClick={() => openOrgView(orgId)}>
                <Eye className="w-4 h-4" /> Open dashboard
              </button>
            </>
          )
        }
      />

      {error ? (
        <LoadError error={error} onRetry={load} />
      ) : !data ? (
        <>
          <SkeletonStats n={4} />
          <SkeletonTable rows={5} cols={6} />
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <MiniStat label="Files" value={nf(data.totals.files)} />
            <MiniStat label="Transactions" value={nf(data.totals.transactions)} />
            <MiniStat label="Flagged" value={nf(data.totals.flagged)} tone="text-amber-300" />
            <MiniStat label="Cases open / closed" value={`${nf(data.totals.casesOpen)} / ${nf(data.totals.casesClosed)}`} />
          </div>

          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: "files", label: "Files and results" },
              { value: "people", label: "People" },
              { value: "actions", label: "Activity" },
            ]}
          />

          <section className="card !p-0 overflow-hidden">
            {tab === "files" && (
              <Table
                empty="Nobody in this organization has uploaded a file yet."
                head={[["File"], ["Uploaded by"], ["When"], ["Status"], ["Transactions", 1], ["Flagged", 1], ["Critical", 1], ["Cases open / closed", 1], ["Results", 1]]}
              >
                {data.files.map((f) => (
                  <Row key={f.jobId}>
                    <Td strong>{f.name}</Td>
                    <Td>
                      {f.uploadedBy?.email || "Removed account"}
                      {f.uploadedBy?.role && <span className="text-slate-500 text-[11px]"> · {f.uploadedBy.role}</span>}
                    </Td>
                    <Td>{ago(f.createdAt)}</Td>
                    <Td>
                      <span className={`capitalize ${JOB_TONE[f.status] || "text-sky-300"}`} title={f.errorMessage || undefined}>
                        {f.status}
                      </span>
                    </Td>
                    <Td right>{nf(f.transactions)}</Td>
                    <Td right>{nf(f.flagged)}</Td>
                    <Td right>{nf(f.critical)}</Td>
                    <Td right>
                      {nf(f.cases.open)} / {nf(f.cases.closed)}
                    </Td>
                    <Td right>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          className="btn-secondary h-8 text-xs whitespace-nowrap"
                          disabled={f.status !== "completed"}
                          aria-label={`Open results of ${f.name}`}
                          onClick={() => openOrgView(orgId, `/analysis/${f.jobId}`)}
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          className="btn-primary h-8 text-xs whitespace-nowrap"
                          disabled={f.status !== "completed" || making[f.jobId]}
                          aria-label={`PDF report of ${f.name}`}
                          onClick={() => downloadPdf(f)}
                        >
                          {making[f.jobId] ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                          {making[f.jobId] ? "Making…" : "PDF"}
                        </button>
                      </div>
                    </Td>
                  </Row>
                ))}
              </Table>
            )}
            {tab === "people" && (
              <Table
                empty="This organization has no members yet. Add an admin from the Organizations page."
                head={[["Person"], ["Role"], ["Files uploaded", 1], ["Last upload"], ["Last action"], ["Last sign-in"]]}
              >
                {data.people.map((p) => (
                  <Row key={p.id}>
                    <Td strong>{p.email}</Td>
                    <Td>
                      <span className="capitalize">{p.role}</span>
                    </Td>
                    <Td right>{nf(p.files)}</Td>
                    <Td>{ago(p.lastUploadAt)}</Td>
                    <Td>{ago(p.lastActionAt)}</Td>
                    <Td>{ago(p.lastSignInAt)}</Td>
                  </Row>
                ))}
              </Table>
            )}
            {tab === "actions" && (
              <Table empty="No recorded actions in the last 90 days." head={[["When"], ["Who"], ["What"], ["Details"]]}>
                {data.actions.map((a) => (
                  <Row key={a.id}>
                    <Td>{ago(a.at)}</Td>
                    <Td strong>
                      {a.email || "—"}
                      {a.role && <span className="text-slate-500 text-[11px] font-normal"> · {a.role}</span>}
                    </Td>
                    <Td>{ACTIONS[a.action] || a.action.replace(/_/g, " ")}</Td>
                    <Td>
                      {[a.file, a.transactionId && `transaction ${a.transactionId}`, a.person, a.change?.replace(/_/g, " "), a.threshold === "platform" ? "platform default" : a.threshold != null && `${scoreText(a.threshold * 100)} / 100`, weightsText(a.weights)]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                    </Td>
                  </Row>
                ))}
              </Table>
            )}
          </section>
          {data.totals.files > data.files.length && tab === "files" && (
            <p className="text-xs text-slate-500">Showing the newest {nf(data.files.length)} files.</p>
          )}
        </>
      )}
    </div>
  );
}
