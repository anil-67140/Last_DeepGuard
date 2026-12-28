import { useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { supabase, fetchAccess } from "../utils/api";
import { setUser, clearUser } from "../store";
import { BrandMark, IconOrgs, IconSignOut } from "../components/icons";
import { Loader2, RefreshCw } from "lucide-react";

/**
 * Shown to a signed-in account that is in no organization (it signed up by itself, or was taken out of one) or whose
 * organization is suspended. Such an account sees no data at all, so instead of empty pages it gets this explanation.
 */
export default function NoOrganizationPage() {
  const { user, session, organization } = useSelector((s) => s.auth);
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [checking, setChecking] = useState(false);
  const suspended = organization?.status === "suspended";

  const recheck = async () => {
    setChecking(true);
    try {
      const { data } = await supabase.auth.getSession();
      const s = data.session || session;
      const access = s ? await fetchAccess(s.access_token) : null;
      if (!access) return toast.error("Could not reach the server. Try again in a moment.");
      dispatch(setUser({ user: s.user, session: s, access }));
      if (access.role || access.superadmin) {
        toast.success(access.organization ? `Welcome to ${access.organization.name}` : "Access granted");
        navigate(access.role ? "/dashboard" : "/platform", { replace: true });
      } else {
        toast("Not added to an organization yet.");
      }
    } finally {
      setChecking(false);
    }
  };

  const signOut = async () => {
    await supabase.auth.signOut();
    dispatch(clearUser());
    navigate("/login");
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-slate-950">
      <div className="card w-full max-w-lg p-8">
        <div className="flex items-center gap-3 mb-8">
          <BrandMark className="w-9 h-9" />
          <div>
            <p className="font-semibold text-white leading-none">DeepGuard</p>
            <p className="text-[11px] text-slate-500 mt-1">AML investigation</p>
          </div>
        </div>

        <div className="w-11 h-11 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center mb-4">
          <IconOrgs className="w-5 h-5 text-slate-300" />
        </div>
        <h1 className="font-serif text-2xl font-semibold text-white">
          {suspended ? `${organization.name} is suspended` : "You're not in an organization yet"}
        </h1>
        <p className="text-sm text-slate-400 mt-2 leading-relaxed">
          {suspended ? (
            <>
              The platform administrator has paused this organization, so its data can't be opened right now. Contact
              them to have it reactivated.
            </>
          ) : (
            <>
              Every organization's data is kept separate, so an account only sees data once it belongs to one. Ask your
              organization's admin to add <strong className="text-slate-200">{user?.email}</strong> in{" "}
              <em>Admin panel → Users</em>. Your role there (admin, auditor or analyst) decides what you can do.
            </>
          )}
        </p>

        <div className="flex flex-wrap gap-2 mt-7">
          <button type="button" onClick={recheck} disabled={checking} className="btn-primary flex items-center gap-2">
            {checking ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            {suspended ? "Check again" : "I've been added — check again"}
          </button>
          <button type="button" onClick={signOut} className="btn-secondary flex items-center gap-2">
            <IconSignOut className="w-4 h-4" /> Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
