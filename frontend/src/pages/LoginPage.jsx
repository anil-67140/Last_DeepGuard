import { useState, useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import { supabase, fetchRole } from "../utils/api";
import { setUser } from "../store";
import toast from "react-hot-toast";
import {
  Eye,
  EyeOff,
  Loader2,
  MailCheck,
  Mail,
  Lock,
  ArrowRight,
  Brain,
  Sparkles,
  Network,
  FileCheck2,
} from "lucide-react";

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

  const FEATURES = [
    {
      icon: Brain,
      title: "Three-model detection",
      text: "Autoencoder → XGBoost scoring with an Isolation Forest anomaly signal.",
    },
    {
      icon: Sparkles,
      title: "Explainable by design",
      text: "SHAP shows exactly which behaviours pushed each risk score up or down.",
    },
    {
      icon: Network,
      title: "Network tracing",
      text: "Follow money across accounts in an interactive transaction graph.",
    },
    {
      icon: FileCheck2,
      title: "Tamper-evident reports",
      text: "PDF forensic reports sealed with a SHA-256 evidence hash.",
    },
  ];

  return (
    <div className="min-h-screen flex app-bg">
      {/* Left — Branding */}
      <div className="hidden lg:flex lg:w-[52%] relative flex-col justify-between p-12 xl:p-16 overflow-hidden border-r border-slate-800/80">
        <div className="absolute inset-0 grid-bg pointer-events-none" />
        <div className="absolute -top-40 -left-40 w-[520px] h-[520px] rounded-full bg-sky-500/10 blur-3xl pointer-events-none" />
        <div className="absolute -bottom-40 right-0 w-[460px] h-[460px] rounded-full bg-indigo-500/10 blur-3xl pointer-events-none" />

        <div className="relative flex items-center gap-3">
          <BrandMark />
          <div>
            <p className="font-bold text-white text-lg leading-none tracking-tight">
              DeepGuard
            </p>
            <p className="text-xs text-slate-400 mt-1">
              AI Financial Forensics Platform
            </p>
          </div>
        </div>

        <div className="relative max-w-xl">
          <span className="chip border-sky-500/25 bg-sky-500/10 text-sky-300 mb-5">
            <i className="w-1.5 h-1.5 rounded-full bg-sky-400" />{" "}
            Anti-Money-Laundering intelligence
          </span>
          <h2 className="text-5xl font-extrabold text-white leading-[1.08] tracking-tight">
            Detect. Explain.
            <br />
            <span className="shimmer-text">Trace the money.</span>
          </h2>
          <p className="text-slate-400 text-base leading-relaxed mt-5 max-w-md">
            Upload transaction files and get every payment scored, explained and
            linked to the accounts behind it — in minutes, not weeks.
          </p>

          <div className="mt-10 grid grid-cols-2 gap-3">
            {FEATURES.map(({ icon: Icon, title, text }, i) => (
              <div
                key={title}
                className="rounded-2xl border border-slate-800 bg-slate-900/50 backdrop-blur p-4 fade-up"
                style={{ animationDelay: `${i * 70}ms` }}
              >
                <div className="w-8 h-8 rounded-lg bg-sky-500/10 border border-sky-500/20 flex items-center justify-center mb-3">
                  <Icon className="w-4 h-4 text-sky-300" />
                </div>
                <p className="text-sm font-semibold text-slate-100">{title}</p>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  {text}
                </p>
              </div>
            ))}
          </div>
        </div>

        <p className="relative text-slate-600 text-xs">
          Iqra University · CS Batch 2023 · Supervised by Dr. Dure e Jabeen
        </p>
      </div>

      {/* Right — Form */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-[400px] fade-up">
          <div className="lg:hidden flex items-center gap-3 mb-10">
            <BrandMark />
            <div>
              <p className="font-bold text-white leading-none">DeepGuard</p>
              <p className="text-xs text-slate-500 mt-1">
                AI Financial Forensics
              </p>
            </div>
          </div>

          {confirmEmail && (
            <div className="mb-6 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 fade-up">
              <div className="flex items-center gap-2 text-emerald-300 font-semibold text-sm mb-1">
                <MailCheck className="w-4 h-4" /> Check your email
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                We sent a confirmation link to{" "}
                <span className="text-white font-medium">{confirmEmail}</span>.
                Click it, then sign in below. (Check your spam folder if you
                don't see it.)
              </p>
              <button
                type="button"
                onClick={() => setConfirmEmail(null)}
                className="mt-2 text-xs text-slate-400 hover:text-slate-200"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Sign in / Register switch */}
          <div className="segmented w-full mb-8" role="tablist">
            {[
              { v: false, l: "Sign in" },
              { v: true, l: "Create account" },
            ].map((t) => (
              <button
                key={t.l}
                type="button"
                role="tab"
                aria-selected={isRegister === t.v}
                aria-pressed={isRegister === t.v}
                onClick={() => setIsRegister(t.v)}
                className="flex-1 !py-2 !text-sm"
              >
                {t.l}
              </button>
            ))}
          </div>

          <h1 className="text-3xl font-bold text-white tracking-tight">
            {isRegister ? "Create your account" : "Welcome back"}
          </h1>
          <p className="text-slate-400 text-sm mt-2 mb-8">
            {isRegister
              ? "Register as a financial auditor to upload and analyse datasets."
              : "Sign in to your forensics workspace."}
          </p>

          <form onSubmit={handleSubmit} className="space-y-5" noValidate>
            <div>
              <label htmlFor="email" className="label">
                Email address
              </label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="auditor@bank.com"
                  className="input w-full h-11 pl-10"
                />
              </div>
            </div>
            <div>
              <label htmlFor="password" className="label">
                Password
              </label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
                <input
                  id="password"
                  type={showPass ? "text" : "password"}
                  autoComplete={
                    isRegister ? "new-password" : "current-password"
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyUp={(e) => setCapsOn(e.getModifierState?.("CapsLock"))}
                  placeholder="••••••••"
                  className="input w-full h-11 pl-10 pr-11"
                />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  aria-label={showPass ? "Hide password" : "Show password"}
                  className="absolute right-2 top-1/2 -translate-y-1/2 icon-btn"
                >
                  {showPass ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
              {capsOn && (
                <p className="text-[11px] text-amber-300 mt-1.5">
                  Caps Lock is on
                </p>
              )}
              {isRegister && !capsOn && (
                <p className="text-[11px] text-slate-500 mt-1.5">
                  At least 6 characters.
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn-primary w-full h-11 group"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              {loading
                ? isRegister
                  ? "Creating account…"
                  : "Signing in…"
                : isRegister
                  ? "Create account"
                  : "Sign in"}
              {!loading && (
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              )}
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-slate-500">
            {isRegister ? "Already have an account? " : "New to DeepGuard? "}
            <button
              type="button"
              onClick={() => setIsRegister(!isRegister)}
              className="text-sky-400 hover:text-sky-300 font-medium transition-colors"
            >
              {isRegister ? "Sign in" : "Create an account"}
            </button>
          </p>

          {/* Demo Buttons (only when VITE_ENABLE_DEMO=true) */}
          {DEMO_ENABLED && (
            <div className="mt-8">
              <div className="flex items-center gap-3 mb-4">
                <div className="h-px flex-1 bg-slate-800" />
                <span className="eyebrow">Quick demo access</span>
                <div className="h-px flex-1 bg-slate-800" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => demoLogin("auditor")}
                  disabled={loading}
                  className="btn-secondary text-xs"
                >
                  Demo Auditor
                </button>
                <button
                  onClick={() => demoLogin("admin")}
                  disabled={loading}
                  className="btn-secondary text-xs"
                >
                  Demo Admin
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function BrandMark() {
  return (
    <div className="w-11 h-11 rounded-xl flex items-center justify-center bg-gradient-to-br from-sky-400 to-indigo-500 shadow-lg shadow-sky-500/30">
      <svg
        viewBox="0 0 24 24"
        className="w-6 h-6"
        fill="none"
        stroke="white"
        strokeWidth="2.2"
        strokeLinejoin="round"
      >
        <path d="M12 3l7.5 2.8v5.6c0 4.6-3.2 8.6-7.5 9.9-4.3-1.3-7.5-5.3-7.5-9.9V5.8z" />
        <path d="M8.8 12.2l2.2 2.2 4.3-4.5" strokeLinecap="round" />
      </svg>
    </div>
  );
}
