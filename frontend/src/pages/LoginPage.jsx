import { useState, useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import { supabase, fetchRole } from "../utils/api";
import { setUser } from "../store";
import toast from "react-hot-toast";
import { Eye, EyeOff, Loader2, MailCheck, Lock } from "lucide-react";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isRegister, setIsRegister] = useState(false);
  const [capsOn, setCapsOn] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState(null); // set after sign-up -> shows the "check your email" screen
  const authUser = useSelector((s) => s.auth.user);
  const dispatch = useDispatch();
  const navigate = useNavigate();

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
        // No role is sent: new accounts are always 'auditor'. The database trigger creates the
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
          toast.success("Account created!");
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
        const role = await fetchRole(data.session.access_token);
        dispatch(setUser({ user: data.user, session: data.session, role }));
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
    };
    const { email: e, password: p } = credentials[role];
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: e,
        password: p,
      });
      if (error) throw error;
      const realRole = await fetchRole(data.session.access_token);
      dispatch(
        setUser({ user: data.user, session: data.session, role: realRole }),
      );
      navigate("/dashboard");
    } catch (err) {
      toast.error(`Demo sign-in failed: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-light min-h-screen flex bg-white text-[#101828]">
      {/* ── Left: the form ── */}
      <div className="w-full lg:w-[46%] flex flex-col px-6 sm:px-12 xl:px-20 py-8">
        <div className="flex items-center gap-2.5">
          <BrandMark />
          <span className="font-semibold text-[17px] tracking-tight">
            DeepGuard
          </span>
          <span className="ml-1 text-[11px] font-medium text-[#475467] border border-[#d0d5dd] rounded px-1.5 py-px">
            AML
          </span>
        </div>

        <div className="flex-1 flex items-center">
          <div className="w-full max-w-[380px] mx-auto lg:mx-0 py-12">
            {confirmEmail && (
              <div className="mb-7 rounded-lg border border-[#abefc6] bg-[#ecfdf3] p-4">
                <div className="flex items-center gap-2 text-[#067647] font-semibold text-sm mb-1">
                  <MailCheck className="w-4 h-4" /> Check your email
                </div>
                <p className="text-[13px] text-[#344054] leading-relaxed">
                  We sent a confirmation link to{" "}
                  <span className="font-semibold">{confirmEmail}</span>. Click
                  it, then sign in below. (Check your spam folder if you don't
                  see it.)
                </p>
                <button
                  type="button"
                  onClick={() => setConfirmEmail(null)}
                  className="mt-2 text-xs font-medium text-[#475467] hover:text-[#101828]"
                >
                  Dismiss
                </button>
              </div>
            )}

            <h1 className="font-serif-display text-[34px] leading-tight text-[#101828]">
              {isRegister ? "Create an account" : "Sign in"}
            </h1>
            <p className="text-[15px] text-[#475467] mt-2 mb-8">
              {isRegister
                ? "New accounts are created as Auditors and can upload and analyse transaction files."
                : "Sign in to review alerts, trace accounts and issue forensic reports."}
            </p>

            <form onSubmit={handleSubmit} className="space-y-5" noValidate>
              <div>
                <label
                  htmlFor="email"
                  className="block text-sm font-medium text-[#344054] mb-1.5"
                >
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
                  className="light-input"
                />
              </div>
              <div>
                <label
                  htmlFor="password"
                  className="block text-sm font-medium text-[#344054] mb-1.5"
                >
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
                    className="light-input pr-11"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(!showPass)}
                    aria-label={showPass ? "Hide password" : "Show password"}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-md text-[#667085] hover:text-[#101828] hover:bg-[#f2f4f7]"
                  >
                    {showPass ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                {capsOn && (
                  <p className="text-[13px] text-[#b54708] mt-1.5">
                    Caps Lock is on.
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full h-11 rounded-lg bg-[#0b2545] hover:bg-[#13315c] active:bg-[#08203d] text-white text-[15px] font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-4 focus-visible:ring-[#0b2545]/20"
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

            <p className="mt-6 text-sm text-[#475467]">
              {isRegister
                ? "Already have an account? "
                : "Don't have an account? "}
              <button
                type="button"
                onClick={() => setIsRegister(!isRegister)}
                className="font-semibold text-[#0b2545] underline underline-offset-4 decoration-[#98a2b3] hover:decoration-[#0b2545]"
              >
                {isRegister ? "Sign in" : "Register"}
              </button>
            </p>

            {/* Demo Buttons (only when VITE_ENABLE_DEMO=true) */}
            {DEMO_ENABLED && (
              <div className="mt-8 pt-6 border-t border-[#eaecf0]">
                <p className="text-xs font-medium text-[#667085] mb-3">
                  Demo accounts
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    ["auditor", "Demo Auditor"],
                    ["admin", "Demo Admin"],
                  ].map(([r, l]) => (
                    <button
                      key={r}
                      onClick={() => demoLogin(r)}
                      disabled={loading}
                      className="h-10 rounded-lg border border-[#d0d5dd] bg-white text-sm font-medium text-[#344054] hover:bg-[#f9fafb] disabled:opacity-60"
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-start gap-2 text-xs text-[#667085] leading-relaxed max-w-[420px]">
          <Lock className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
          <span>
            Sessions end after a period of inactivity and every action is
            recorded in the audit log.
          </span>
        </div>
      </div>

      {/* ── Right: what the product actually does ── */}
      <div className="hidden lg:flex flex-1 bg-[#f3f4f1] border-l border-[#e4e5e0] items-center justify-center p-12 xl:p-16">
        <div className="w-full max-w-[560px]">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#7a5c1e]">
            Anti-money-laundering investigation
          </p>
          <h2 className="font-serif-display text-[40px] leading-[1.12] text-[#101828] mt-3">
            Every transfer scored, explained and traceable.
          </h2>
          <p className="text-[15px] text-[#475467] mt-4 leading-relaxed max-w-[480px]">
            Upload a transaction file and DeepGuard ranks each payment by
            laundering risk, shows the reasons behind every score, and lets you
            follow the money from account to account.
          </p>

          <AlertQueuePreview />

          <dl className="grid grid-cols-3 mt-8 border-t border-[#dcddd6]">
            {[
              ["Detection", "Autoencoder + XGBoost"],
              ["Reasons", "SHAP per transaction"],
              ["Evidence", "SHA-256 sealed PDF"],
            ].map(([k, v]) => (
              <div key={k} className="pt-4 pr-4">
                <dt className="text-xs text-[#667085]">{k}</dt>
                <dd className="text-sm font-semibold text-[#101828] mt-0.5">
                  {v}
                </dd>
              </div>
            ))}
          </dl>

          <p className="text-xs text-[#98a2b3] mt-10">
            Iqra University · CS Batch 2023 · Supervised by Dr. Dure e Jabeen
          </p>
        </div>
      </div>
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
  const tone = {
    Critical: {
      bar: "#b42318",
      text: "#b42318",
      bg: "#fef3f2",
      border: "#fecdca",
    },
    High: { bar: "#dc6803", text: "#b54708", bg: "#fffaeb", border: "#fedf89" },
    Medium: {
      bar: "#475467",
      text: "#344054",
      bg: "#f2f4f7",
      border: "#d0d5dd",
    },
  };
  return (
    <div className="mt-9 rounded-xl bg-white border border-[#e4e5e0] shadow-[0_1px_2px_rgba(16,24,40,.06),0_12px_24px_-12px_rgba(16,24,40,.12)] overflow-hidden">
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#eaecf0]">
        <p className="text-sm font-semibold text-[#101828]">Alert queue</p>
        <p className="text-xs text-[#667085]">sorted by risk score</p>
      </div>
      <table className="w-full text-[13px]">
        <thead>
          <tr className="text-left text-xs text-[#667085] bg-[#f9fafb]">
            <th className="font-medium px-5 py-2">Transaction</th>
            <th className="font-medium py-2">Amount</th>
            <th className="font-medium py-2">Risk</th>
            <th className="font-medium py-2 pr-5 text-right">Level</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const t = tone[r.level];
            return (
              <tr key={r.id} className="border-t border-[#f2f4f7]">
                <td className="px-5 py-2.5">
                  <p className="font-medium text-[#101828] font-mono text-[12px]">
                    {r.id}
                  </p>
                  <p className="text-[11px] text-[#667085] font-mono">
                    {r.from} → {r.to}
                  </p>
                </td>
                <td className="py-2.5 text-[#101828] tabular-nums">
                  {r.amt}
                  <span className="block text-[11px] text-[#667085]">
                    {r.via}
                  </span>
                </td>
                <td className="py-2.5">
                  <div className="flex items-center gap-2">
                    <div className="w-16 h-1.5 rounded-full bg-[#eaecf0] overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${r.score}%`, background: t.bar }}
                      />
                    </div>
                    <span className="tabular-nums font-semibold text-[#101828]">
                      {r.score}
                    </span>
                  </div>
                </td>
                <td className="py-2.5 pr-5 text-right">
                  <span
                    className="inline-block text-[11px] font-semibold px-2 py-0.5 rounded-md border"
                    style={{
                      color: t.text,
                      background: t.bg,
                      borderColor: t.border,
                    }}
                  >
                    {r.level}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="px-5 py-2.5 text-[11px] text-[#98a2b3] border-t border-[#f2f4f7]">
        Illustration — not real accounts.
      </p>
    </div>
  );
}

function BrandMark() {
  return (
    <div className="w-8 h-8 rounded-md flex items-center justify-center bg-[#0b2545]">
      <svg
        viewBox="0 0 24 24"
        className="w-[18px] h-[18px]"
        fill="none"
        stroke="white"
        strokeWidth="2"
        strokeLinejoin="round"
      >
        <path d="M12 3l7.5 2.8v5.6c0 4.6-3.2 8.6-7.5 9.9-4.3-1.3-7.5-5.3-7.5-9.9V5.8z" />
        <path d="M8.8 12.2l2.2 2.2 4.3-4.5" strokeLinecap="round" />
      </svg>
    </div>
  );
}
