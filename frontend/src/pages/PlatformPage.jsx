import { useCallback, useEffect, useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { Loader2, Plus, UserPlus, Trash2, X, Pause, Play, Pencil, Check, ShieldCheck } from "lucide-react";
import { platformAPI } from "../utils/api";
import { PageHeader, Notice, EmptyState, MiniStat, SkeletonTable, timeAgo, nf } from "../components/ui";
import { IconOrgs } from "../components/icons";

/**
 * Platform console (superadmin). Each organization's data is completely separate; from here the superadmin creates
 * organizations with their first admin, manages members, suspends or deletes organizations, places accounts that
 * signed up by themselves, and decides who else is a superadmin. An organization's work (people, files, results) opens
 * on its own page, one organization at a time (OrgActivityPage).
 */
const ROLES = ["admin", "auditor", "analyst"];
const ROLE_HINT = {
  admin: "everything inside the organization, incl. its users",
  auditor: "uploads, cases, reports, exports",
  analyst: "view only",
};
const errMsg = (e) => e?.response?.data?.error || e?.message || "Something went wrong";

export default function PlatformPage() {
  const me = useSelector((s) => s.auth);
  const [orgs, setOrgs] = useState(null);
  const [waiting, setWaiting] = useState([]);
  const [supers, setSupers] = useState([]);
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState(null);

  const load = useCallback(async () => {
    try {
      const [o, w, s] = await Promise.all([platformAPI.organizations(), platformAPI.unassigned(), platformAPI.superadmins()]);
      setOrgs(o.data);
      setWaiting(w.data);
      setSupers(s.data);
      setError(null);
    } catch (e) {
      setError(errMsg(e));
      setOrgs((x) => x || []);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const totals = useMemo(() => {
    const list = orgs || [];
    return {
      orgs: list.length,
      active: list.filter((o) => o.status === "active").length,
      members: list.reduce((a, o) => a + (o.members?.total || 0), 0),
      analyses: list.reduce((a, o) => a + (o.analyses || 0), 0),
    };
  }, [orgs]);
  const open = (orgs || []).find((o) => o.orgId === openId) || null;

  return (
    <div className="page">
      <PageHeader
        eyebrow="Platform"
        title="Organizations"
        sub="Every organization works on its own data with its own admins, auditors and analysts. Create organizations and their first admin here; each admin then manages their own team."
        actions={
          <button type="button" className="btn-primary flex items-center gap-2" onClick={() => setCreating(true)}>
            <Plus className="w-4 h-4" /> New organization
          </button>
        }
      />

      {error && <Notice tone="error">{error}</Notice>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <MiniStat label="Organizations" value={nf(totals.orgs)} />
        <MiniStat label="Active" value={nf(totals.active)} tone="text-emerald-300" />
        <MiniStat label="Members" value={nf(totals.members)} />
        <MiniStat label="Waiting for an organization" value={nf(waiting.length)} tone={waiting.length ? "text-amber-300" : "text-white"} />
      </div>

      <section className="card !p-0 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-700 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">All organizations</h2>
            <p className="text-xs text-slate-500 mt-0.5">{nf(totals.analyses)} analyses in total. Click an organization to manage it, or View work to see its people, files and results.</p>
          </div>
        </div>
        {orgs === null ? (
          <SkeletonTable rows={4} cols={6} title={false} className="p-4" />
        ) : orgs.length === 0 ? (
          <EmptyState
            icon={IconOrgs}
            title="No organizations yet"
            action={
              <button type="button" className="btn-primary" onClick={() => setCreating(true)}>
                Create the first one
              </button>
            }
          >
            An organization is a bank or team that analyses its own transactions. Its data is never visible to another
            organization.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-slate-700 text-left text-xs text-slate-400">
                  <th className="px-5 py-2.5 font-semibold">Organization</th>
                  <th className="px-3 py-2.5 font-semibold">Members</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Analyses</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Transactions</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Flagged</th>
                  <th className="px-3 py-2.5 font-semibold">Last analysis</th>
                  <th className="px-5 py-2.5 font-semibold">Status</th>
                  <th className="px-5 py-2.5"><span className="sr-only">Work</span></th>
                </tr>
              </thead>
              <tbody>
                {orgs.map((o) => (
                  <tr
                    key={o.orgId}
                    onClick={() => setOpenId(o.orgId)}
                    className={`border-b border-slate-800 cursor-pointer transition-colors hover:bg-slate-800/60 ${openId === o.orgId ? "bg-slate-800/60" : ""}`}
                  >
                    <td className="px-5 py-3">
                      <button type="button" className="text-left font-semibold text-slate-100 hover:underline" onClick={() => setOpenId(o.orgId)}>
                        {o.name}
                      </button>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {o.isDefault ? "Holds the data from before organizations · " : ""}created {timeAgo(o.createdAt)}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-slate-300 tabular-nums">
                      {o.members.total}
                      <span className="text-slate-500 text-[11px] ml-1.5">
                        {o.members.admin} admin · {o.members.auditor} auditor · {o.members.analyst} analyst
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-300">{nf(o.analyses)}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-300">{nf(o.transactions)}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-300">{nf(o.flagged)}</td>
                    <td className="px-3 py-3 text-slate-400">{o.lastAnalysisAt ? timeAgo(o.lastAnalysisAt) : "—"}</td>
                    <td className="px-5 py-3">
                      <StatusChip status={o.status} />
                    </td>
                    <td className="px-5 py-3 text-right">
                      <Link
                        to={`/platform/${o.orgId}`}
                        onClick={(e) => e.stopPropagation()}
                        className="btn-secondary h-8 text-xs whitespace-nowrap"
                        aria-label={`View work of ${o.name}`}
                      >
                        View work
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid lg:grid-cols-2 gap-6">
        <WaitingAccounts waiting={waiting} orgs={orgs || []} onDone={load} />
        <Superadmins list={supers} myEmail={me.user?.email} onDone={load} />
      </div>

      {creating && (
        <CreateOrgDialog
          onClose={() => setCreating(false)}
          onCreated={(o) => {
            setCreating(false);
            load();
            setOpenId(o.orgId);
          }}
        />
      )}
      {open && <OrgDrawer org={open} onClose={() => setOpenId(null)} onChanged={load} />}
    </div>
  );
}

export function StatusChip({ status }) {
  return status === "active" ? (
    <span className="chip text-emerald-300 bg-emerald-500/10 border-emerald-500/25">Active</span>
  ) : (
    <span className="chip text-amber-300 bg-amber-500/10 border-amber-500/25">Suspended</span>
  );
}

function Modal({ title, onClose, children, wide = false }) {
  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm fade-in" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`card w-full ${wide ? "max-w-2xl" : "max-w-md"} max-h-[90vh] overflow-y-auto scale-in`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-700">
          <h2 className="text-base font-semibold text-white">{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

function CreateOrgDialog({ onClose, onCreated }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (password && password.length < 6) return toast.error("The password must be at least 6 characters");
    setBusy(true);
    try {
      const { data } = await platformAPI.createOrganization({ name, admin: { email, password: password || undefined } });
      toast.success(`${data.name} created — ${email} is its admin`);
      onCreated(data);
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="New organization" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="org-name">Organization name</label>
          <input id="org-name" className="input w-full" required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Meezan Bank — Compliance" autoFocus />
        </div>
        <div className="rounded-lg border border-slate-700 p-4 space-y-3">
          <p className="text-xs text-slate-400">
            <strong className="text-slate-200">First admin.</strong> They sign in with this email and add the rest of their
            team (auditors, analysts, more admins) themselves.
          </p>
          <div>
            <label className="label" htmlFor="org-admin-email">Admin email</label>
            <input id="org-admin-email" type="email" className="input w-full" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="admin@bank.com" />
          </div>
          <div>
            <label className="label" htmlFor="org-admin-pass">Password</label>
            <input id="org-admin-pass" type="text" className="input w-full" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="min. 6 characters — leave empty if the account exists" />
            <p className="text-[11px] text-slate-500 mt-1">Share it with them securely; they can change it after signing in.</p>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary flex items-center gap-2" disabled={busy}>
            {busy && <Loader2 className="w-4 h-4 animate-spin" />} Create organization
          </button>
        </div>
      </form>
    </Modal>
  );
}

function OrgDrawer({ org, onClose, onChanged }) {
  const [members, setMembers] = useState(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(org.name);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ email: "", password: "", role: "auditor" });

  const loadMembers = useCallback(() => {
    platformAPI
      .members(org.orgId)
      .then((r) => setMembers(r.data))
      .catch((e) => {
        toast.error(errMsg(e));
        setMembers([]);
      });
  }, [org.orgId]);
  useEffect(() => {
    setMembers(null);
    setName(org.name);
    setEditing(false);
    loadMembers();
  }, [org.orgId, org.name, loadMembers]);
  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const run = async (fn, okMsg) => {
    setBusy(true);
    try {
      await fn();
      if (okMsg) toast.success(okMsg);
      onChanged();
      loadMembers();
      return true;
    } catch (e) {
      toast.error(errMsg(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const rename = () => run(() => platformAPI.updateOrganization(org.orgId, { name }), "Renamed").then((ok) => ok && setEditing(false));
  const toggle = () => {
    const next = org.status === "active" ? "suspended" : "active";
    if (next === "suspended" && !window.confirm(`Suspend ${org.name}? Its members can no longer sign in to its data until you reactivate it.`)) return;
    run(() => platformAPI.updateOrganization(org.orgId, { status: next }), next === "active" ? "Reactivated" : "Suspended");
  };
  const remove = () => {
    if (!window.confirm(`Delete ${org.name}? Its members keep their accounts but leave the organization.`)) return;
    run(() => platformAPI.deleteOrganization(org.orgId), "Organization deleted").then((ok) => ok && onClose());
  };
  const add = async (e) => {
    e.preventDefault();
    const ok = await run(() => platformAPI.addMember(org.orgId, { ...form, password: form.password || undefined }), `${form.email} added as ${form.role}`);
    if (ok) setForm({ email: "", password: "", role: "auditor" });
  };
  const canDelete = !org.isDefault && org.analyses === 0;

  return createPortal(
    <div className="fixed inset-0 z-[55] flex justify-end bg-black/50 fade-in" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Manage ${org.name}`}
        className="h-full w-full max-w-xl bg-slate-900 border-l border-slate-700 overflow-y-auto shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 bg-slate-900 border-b border-slate-700 px-5 py-4 flex items-start gap-3">
          <div className="flex-1 min-w-0">
            {editing ? (
              <div className="flex items-center gap-2">
                <input className="input flex-1" value={name} onChange={(e) => setName(e.target.value)} aria-label="Organization name" autoFocus />
                <button type="button" className="icon-btn" onClick={rename} disabled={busy} aria-label="Save name">
                  <Check className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-semibold text-white truncate">{org.name}</h2>
                <button type="button" className="icon-btn" onClick={() => setEditing(true)} aria-label="Rename">
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <div className="flex items-center gap-2 mt-1.5">
              <StatusChip status={org.status} />
              <span className="text-xs text-slate-500">
                {nf(org.analyses)} analyses · {nf(org.flagged)} flagged
              </span>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-6">
          <section>
            <h3 className="eyebrow mb-3">Members</h3>
            {members === null ? (
              <SkeletonTable rows={3} cols={3} title={false} />
            ) : members.length === 0 ? (
              <p className="text-sm text-slate-500">No members. Add an admin below.</p>
            ) : (
              <ul className="divide-y divide-slate-800 border border-slate-700 rounded-lg">
                {members.map((m) => (
                  <li key={m.id} className="flex items-center gap-3 px-3 py-2.5">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-slate-200 truncate">{m.email}</p>
                      <p className="text-[11px] text-slate-500">
                        {m.lastSignInAt ? `signed in ${timeAgo(m.lastSignInAt)}` : "never signed in"}
                        {m.superadmin ? " · superadmin" : ""}
                      </p>
                    </div>
                    <select
                      className="input h-8 text-xs w-28"
                      value={m.role || "analyst"}
                      disabled={busy}
                      onChange={(e) => run(() => platformAPI.setMemberRole(org.orgId, m.id, e.target.value), `${m.email} is now ${e.target.value}`)}
                      aria-label={`Role of ${m.email}`}
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="icon-btn hover:text-red-400"
                      disabled={busy}
                      aria-label={`Remove ${m.email}`}
                      title="Take out of the organization (the account is kept)"
                      onClick={() =>
                        window.confirm(`Take ${m.email} out of ${org.name}? The account is kept but sees no data until added somewhere.`) &&
                        run(() => platformAPI.removeMember(org.orgId, m.id), `${m.email} removed`)
                      }
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-lg border border-slate-700 p-4">
            <h3 className="text-sm font-semibold text-white mb-1">Add a member</h3>
            <p className="text-xs text-slate-500 mb-3">
              An existing account without an organization is added as it is; for a new email give a password.
            </p>
            <form onSubmit={add} className="grid sm:grid-cols-2 gap-3">
              <input type="email" required className="input sm:col-span-2" placeholder="person@bank.com" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} aria-label="Email" />
              <input type="text" className="input" placeholder="Password (new accounts)" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} aria-label="Password" />
              <select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} aria-label="Role">
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r} — {ROLE_HINT[r]}
                  </option>
                ))}
              </select>
              <button type="submit" className="btn-primary sm:col-span-2 flex items-center justify-center gap-2" disabled={busy}>
                <UserPlus className="w-4 h-4" /> Add member
              </button>
            </form>
          </section>

          <section className="space-y-3">
            <h3 className="eyebrow">Organization</h3>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-secondary flex items-center gap-2" onClick={toggle} disabled={busy}>
                {org.status === "active" ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {org.status === "active" ? "Suspend" : "Reactivate"}
              </button>
              <button
                type="button"
                className="btn-danger flex items-center gap-2"
                onClick={remove}
                disabled={busy || !canDelete}
                title={canDelete ? "" : org.isDefault ? "The default organization cannot be deleted" : "Organizations with analyses can only be suspended"}
              >
                <Trash2 className="w-4 h-4" /> Delete
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              Suspending blocks every member at once and keeps all data. Only an organization without analyses can be
              deleted.
            </p>
          </section>
        </div>
      </aside>
    </div>,
    document.body,
  );
}

function WaitingAccounts({ waiting, orgs, onDone }) {
  const [choice, setChoice] = useState({});
  const [busy, setBusy] = useState(null);
  const active = orgs.filter((o) => o.status === "active");
  const place = async (u) => {
    const c = choice[u.id] || {};
    const orgId = c.orgId || active[0]?.orgId;
    const role = c.role || "analyst";
    if (!orgId) return toast.error("Create an organization first");
    setBusy(u.id);
    try {
      await platformAPI.addMember(orgId, { email: u.email, role });
      toast.success(`${u.email} added`);
      onDone();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="card p-5">
      <h2 className="text-sm font-semibold text-white">Waiting for an organization</h2>
      <p className="text-xs text-slate-500 mt-0.5 mb-4">Accounts that signed up by themselves. They see no data until they are placed.</p>
      {waiting.length === 0 ? (
        <p className="text-sm text-slate-500">Nobody is waiting.</p>
      ) : (
        <ul className="space-y-2">
          {waiting.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-700 px-3 py-2">
              <div className="flex-1 min-w-[10rem]">
                <p className="text-sm text-slate-200 truncate">{u.email}</p>
                <p className="text-[11px] text-slate-500">signed up {timeAgo(u.createdAt)}</p>
              </div>
              <select
                className="input h-8 text-xs w-36"
                aria-label={`Organization for ${u.email}`}
                value={choice[u.id]?.orgId || active[0]?.orgId || ""}
                onChange={(e) => setChoice({ ...choice, [u.id]: { ...choice[u.id], orgId: e.target.value } })}
              >
                {active.map((o) => (
                  <option key={o.orgId} value={o.orgId}>
                    {o.name}
                  </option>
                ))}
              </select>
              <select
                className="input h-8 text-xs w-24"
                aria-label={`Role for ${u.email}`}
                value={choice[u.id]?.role || "analyst"}
                onChange={(e) => setChoice({ ...choice, [u.id]: { ...choice[u.id], role: e.target.value } })}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
              <button type="button" className="btn-secondary h-8 text-xs flex items-center gap-1.5" disabled={busy === u.id} onClick={() => place(u)}>
                {busy === u.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />} Add
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Superadmins({ list, myEmail, onDone }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const act = async (fn, msg) => {
    setBusy(true);
    try {
      await fn();
      toast.success(msg);
      setEmail("");
      onDone();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card p-5">
      <h2 className="text-sm font-semibold text-white flex items-center gap-2">
        <ShieldCheck className="w-4 h-4 text-amber-300" /> Platform superadmins
      </h2>
      <p className="text-xs text-slate-500 mt-0.5 mb-4">
        They manage organizations, the shared AI model settings and backups. They can view each organization's work but not change it.
      </p>
      <ul className="space-y-1.5 mb-4">
        {list.map((s) => (
          <li key={s.email} className="flex items-center gap-2 text-sm">
            <span className="flex-1 text-slate-200 truncate">
              {s.email}
              {s.email === String(myEmail).toLowerCase() && <span className="text-slate-500"> (you)</span>}
            </span>
            {s.source === "env" ? (
              <span className="text-[11px] text-slate-500" title="Set in SUPERADMIN_EMAILS on the server">
                server setting
              </span>
            ) : (
              <button
                type="button"
                className="icon-btn hover:text-red-400"
                disabled={busy}
                aria-label={`Remove ${s.email}`}
                onClick={() => window.confirm(`Remove superadmin access from ${s.email}?`) && act(() => platformAPI.removeSuperadmin(s.email), "Superadmin removed")}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          act(() => platformAPI.addSuperadmin(email), `${email} is now a superadmin`);
        }}
      >
        <input type="email" required className="input flex-1 h-9" placeholder="existing account email" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Superadmin email" />
        <button type="submit" className="btn-secondary h-9" disabled={busy}>
          Add
        </button>
      </form>
    </section>
  );
}
