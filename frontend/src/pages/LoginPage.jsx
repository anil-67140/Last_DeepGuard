import { useState, useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import { supabase, fetchAccess } from "../utils/api";
import { setUser } from "../store";
import toast from "react-hot-toast";
import { Eye, EyeOff, Loader2, MailCheck } from "lucide-react";
import { BrandMark, IconLock, IconSun, IconMoon } from "../components/icons";
import { useTheme } from "../utils/theme";
import { prefetchRoute } from "./lazy";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isRegister, setIsRegister] = useState(false);
  const [capsOn, setCapsOn] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState(null); // set after sign-up -> shows the "check your email" screen
  const authUser = useSelector((s) => s.auth.user);
  const [theme, , setThemePref] = useTheme();
  const dispatch = useDispatch();
  const navigate = useNavigate();

  // Load the dashboard's code while the user types, so it opens right after sign-in.
  useEffect(() => {
    const t = setTimeout(() => prefetchRoute("/dashboard"), 300);
    return () => clearTimeout(t);
  }, []);

  // Already signed in (e.g. just came back from the email-confirmation link) -> go to the dashboard.
  useEffect(() => {
    if (authUser) navigate("/dashboard", { replace: true });
  }, [authUser]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email || !password)
      return toast.error("Please enter your email and password");
    if (isRegister && password.length < 6)
      return toast.error("Password must be at least 6 characters");
    setLoading(true);
    try {
      if (isRegister) {
        // No role is sent: new accounts belong to no organization until an admin adds them. The database trigger creates the
        // row in the `profiles` table; admins are promoted only by an existing admin.
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          // Where the link in the confirmation email sends the user back to (must be allowed in
          // Supabase -> Authentication -> URL Configuration -> Redirect URLs).
          options: { emailRedirectTo: `${window.location.origin}/login` },
        });
        if (error) throw error;
        if (data.user && data.user.identities?.length === 0) {
          throw new Error("This email is already registered");
        }
        if (data.session) {
          // Email confirmation is switched OFF in Supabase: the user is already signed in.
          toast.success("Account created. Ask your organization's admin to add this email — until then it sees no data.");
        } else {
          setConfirmEmail(email); // show the "check your email" screen
          setPassword("");
          setIsRegister(false);
        }
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (error) throw error;
        const access = await fetchAccess(data.session.access_token);
        dispatch(setUser({ user: data.user, session: data.session, access }));
        toast.success("Welcome back!");
        navigate("/dashboard");
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Demo accounts are OFF unless VITE_ENABLE_DEMO=true at build time (never enable in production:
  // the demo credentials ship inside the JavaScript bundle). Signs in to REAL Supabase demo accounts —
  // there is no fake/mock session any more; if the sign-in fails the user sees the error.
  const DEMO_ENABLED = import.meta.env.VITE_ENABLE_DEMO === "true";
  const demoLogin = async (role) => {
    setLoading(true);
    const credentials = {
      admin: {
        email: "admin@deepguard.demo",
        password: import.meta.env.VITE_DEMO_PASSWORD || "",
      },
      auditor: {
        email: "auditor@deepguard.demo",
        password: import.meta.env.VITE_DEMO_PASSWORD || "",
      },
      analyst: {
        email: "analyst@deepguard.demo",
        password: import.meta.env.VITE_DEMO_PASSWORD || "",
      },
    };
    const { email: e, password: p } = credentials[role];
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: e,
        password: p,
      });
      if (error) throw error;
      const access = await fetchAccess(data.session.access_token);
      dispatch(
        setUser({ user: data.user, session: data.session, access }),
      );
      navigate("/dashboard");
    } catch (err) {
      toast.error(`Demo sign-in failed: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex bg-slate-900 text-white">
      {/* ── Left: the form ── */}
      <div className="w-full lg:w-[46%] flex flex-col px-6 sm:px-12 xl:px-20 py-8">
        <div className="flex items-center gap-2.5">
          <BrandMark className="w-8 h-8" />
          <span className="font-semibold text-[17px]">DeepGuard</span>
          <span className="ml-1 text-[11px] font-medium text-slate-400 border border-slate-600 rounded px-1.5 py-px">
            AML
          </span>
          <button
            type="button"
            onClick={() => setThemePref(theme === "light" ? "dark" : "light")}
            className="icon-btn ml-auto"
            aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
            title={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
          >
            {theme === "light" ? (
              <IconMoon className="w-[18px] h-[18px]" />
            ) : (
              <IconSun className="w-[18px] h-[18px]" />
            )}
          </button>
        </div>

        <div className="flex-1 flex items-center">
          <div className="w-full max-w-[380px] mx-auto lg:mx-0 py-12">
            {confirmEmail ? (
              <ConfirmEmail
                email={confirmEmail}
                onBack={() => setConfirmEmail(null)}
              />
            ) : (
            <>
            <h1 className="font-serif font-semibold text-[34px] leading-tight text-white">
              {isRegister ? "Create an account" : "Sign in"}
            </h1>
            <p className="text-[15px] text-slate-400 mt-2 mb-8">
              {isRegister
                ? "After you confirm your email, your organization's admin adds you. Until then you see no data."
                : "Sign in to review alerts, trace accounts and issue forensic reports."}
            </p>

            <form onSubmit={handleSubmit} className="space-y-5" noValidate>
              <div>
                <label htmlFor="email" className="label">
                  Work email
                </label>
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@bank.com"
                  className="input w-full h-11 !text-[15px]"
                />
              </div>
              <div>
                <label htmlFor="password" className="label">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPass ? "text" : "password"}
                    autoComplete={
                      isRegister ? "new-password" : "current-password"
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyUp={(e) => setCapsOn(e.getModifierState?.("CapsLock"))}
                    placeholder={
                      isRegister
                        ? "At least 6 characters"
                        : "Enter your password"
                    }
                    className="input w-full h-11 pr-11 !text-[15px]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(!showPass)}
                    aria-label={showPass ? "Hide password" : "Show password"}
                    className="icon-btn absolute right-1.5 top-1/2 -translate-y-1/2"
                  >
                    {showPass ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                {capsOn && (
                  <p className="text-[13px] text-amber-300 mt-1.5">
                    Caps Lock is on.
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={loading}
                className="btn-primary w-full h-11 !text-[15px]"
              >
                {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                {loading
                  ? isRegister
                    ? "Creating account…"
                    : "Signing in…"
                  : isRegister
                    ? "Create account"
                    : "Sign in"}
              </button>
            </form>

            <p className="mt-6 text-sm text-slate-400">
              {isRegister
                ? "Already have an account? "
                : "Don't have an account? "}
              <button
                type="button"
                onClick={() => setIsRegister(!isRegister)}
                className="font-semibold text-white underline underline-offset-4 decoration-slate-500 hover:decoration-current"
              >
                {isRegister ? "Sign in" : "Register"}
              </button>
            </p>

            {/* Demo Buttons (only when VITE_ENABLE_DEMO=true) */}
            {DEMO_ENABLED && (
              <div className="mt-8 pt-6 border-t border-slate-700">
                <p className="text-xs font-medium text-slate-500 mb-3">
                  Demo accounts
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    ["analyst", "Analyst"],
                    ["auditor", "Auditor"],
                    ["admin", "Admin"],
                  ].map(([r, l]) => (
                    <button
                      key={r}
                      onClick={() => demoLogin(r)}
                      disabled={loading}
                      className="btn-secondary h-10"
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>
            )}
            </>
            )}
          </div>
        </div>

        <div className="flex items-start gap-2 text-xs text-slate-500 leading-relaxed max-w-[420px]">
          <IconLock className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
          <span>
            Sessions end after a period of inactivity and every action is
            recorded in the audit log.
          </span>
        </div>
      </div>

      {/* ── Right: what the product actually does ── */}
      <div className="hidden lg:flex flex-1 bg-slate-950 border-l border-slate-700 items-center justify-center p-12 xl:p-16">
        <div className="w-full max-w-[560px]">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-amber-400">
            Anti-money-laundering investigation
          </p>
          <h2 className="font-serif font-semibold text-[40px] leading-[1.12] text-white mt-3">
            Every transfer scored, explained and traceable.
          </h2>
          <p className="text-[15px] text-slate-400 mt-4 leading-relaxed max-w-[480px]">
            Upload a transaction file and DeepGuard ranks each payment by
            laundering risk, shows the reasons behind every score, and lets you
            follow the money from account to account.
          </p>

          <AlertQueuePreview />

          <dl className="grid grid-cols-3 mt-8 border-t border-slate-700">
            {[
              ["Detection", "Autoencoder + XGBoost"],
              ["Reasons", "SHAP per transaction"],
              ["Evidence", "SHA-256 sealed PDF"],
            ].map(([k, v]) => (
              <div key={k} className="pt-4 pr-4">
                <dt className="text-xs text-slate-500">{k}</dt>
                <dd className="text-sm font-semibold text-white mt-0.5">{v}</dd>
              </div>
            ))}
          </dl>

          <p className="text-xs text-slate-500 mt-10">
            Iqra University · CS Batch 2023 · Supervised by Dr. Dure e Jabeen
          </p>
        </div>
      </div>
    </div>
  );
}

const RESEND_WAIT = 60; // seconds; Supabase refuses faster repeats

/** After sign-up: what to do next, with a way to get the email again or fix a typo. */
function ConfirmEmail({ email, onBack }) {
  const [wait, setWait] = useState(RESEND_WAIT);
  const [sending, setSending] = useState(false);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const resend = async () => {
    setSending(true);
    try {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email,
        options: { emailRedirectTo: `${window.location.origin}/login` },
      });
      if (error) throw error;
      toast.success("Confirmation email sent again");
      setWait(RESEND_WAIT);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div role="status">
      <span className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 mb-5">
        <MailCheck className="w-6 h-6" />
      </span>
      <h1 className="font-serif font-semibold text-[34px] leading-tight text-white">
        Check your email
      </h1>
      <p className="text-[15px] text-slate-400 mt-2">
        We sent a confirmation link to
      </p>
      <p className="text-[15px] font-semibold text-white break-all">{email}</p>

      <ol className="mt-6 space-y-3 text-sm text-slate-300">
        {[
          "Open the email from DeepGuard. If it isn’t in your inbox, look in Spam or Promotions.",
          "Press “Confirm my email”.",
          "Come back here and sign in.",
        ].map((step, i) => (
          <li key={step} className="flex gap-3">
            <span className="w-6 h-6 rounded-full border border-slate-600 text-xs font-semibold text-slate-300 flex items-center justify-center flex-shrink-0">
              {i + 1}
            </span>
            <span className="pt-0.5">{step}</span>
          </li>
        ))}
      </ol>

      <button
        type="button"
        onClick={onBack}
        className="btn-primary w-full h-11 !text-[15px] mt-7"
      >
        Go to sign in
      </button>
      <button
        type="button"
        onClick={resend}
        disabled={sending || wait > 0}
        className="btn-secondary w-full h-11 mt-3"
      >
        {sending && <Loader2 className="w-4 h-4 animate-spin" />}
        {wait > 0 ? `Resend email in ${wait}s` : "Resend email"}
      </button>
    </div>
  );
}

/** A static, illustrative slice of the alert queue — shows a newcomer what they will be working with. */
function AlertQueuePreview() {
  const rows = [
    {
      id: "TX-118402",
      from: "8001A2C40",
      to: "8003B7E10",
      amt: "$120,000",
      via: "Wire",
      score: 94,
      level: "Critical",
    },
    {
      id: "TX-118377",
      from: "80E1F4410",
      to: "8009D4F20",
      amt: "$48,250",
      via: "ACH",
      score: 81,
      level: "Critical",
    },
    {
      id: "TX-117960",
      from: "800A61B90",
      to: "8005CC0A1",
      amt: "$9,900",
      via: "Cash",
      score: 63,
      level: "High",
    },
    {
      id: "TX-117512",
      from: "8002F1D33",
      to: "800B7A2E4",
      amt: "$2,140",
      via: "Cheque",
      score: 41,
      level: "Medium",
    },
  ];
  const bar = { Critical: "#dc2626", High: "#ea580c", Medium: "#64748b" };
  const badge = {
    Critical: "badge-critical",
    High: "badge-high",
    Medium: "badge-medium",
  };
  return (
    <div className="mt-9 card !p-0 overflow-hidden">
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-700">
        <p className="text-sm font-semibold text-white">Alert queue</p>
        <p className="text-xs text-slate-500">sorted by risk score</p>
      </div>
      <table className="w-full text-[13px]">
        <thead>
          <tr className="text-left text-xs text-slate-500 bg-slate-950">
            <th className="font-medium px-5 py-2">Transaction</th>
            <th className="font-medium py-2">Amount</th>
            <th className="font-medium py-2">Risk</th>
            <th className="font-medium py-2 pr-5 text-right">Level</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-slate-800">
              <td className="px-5 py-2.5">
                <p className="font-medium text-white font-mono text-[12px]">
                  {r.id}
                </p>
                <p className="text-[11px] text-slate-500 font-mono">
                  {r.from} → {r.to}
                </p>
              </td>
              <td className="py-2.5 text-white tabular-nums">
                {r.amt}
                <span className="block text-[11px] text-slate-500">
                  {r.via}
                </span>
              </td>
              <td className="py-2.5">
                <div className="flex items-center gap-2">
                  <div className="w-16 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${r.score}%`, background: bar[r.level] }}
                    />
                  </div>
                  <span className="tabular-nums font-semibold text-white">
                    {r.score}
                  </span>
                </div>
              </td>
              <td className="py-2.5 pr-5 text-right">
                <span className={badge[r.level]}>{r.level}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-5 py-2.5 text-[11px] text-slate-500 border-t border-slate-800">
        Illustration — not real accounts.
      </p>
    </div>
  );
}
