import { Suspense, useEffect, useState } from "react";
import { Outlet, NavLink, useNavigate, useLocation } from "react-router-dom";
import AppErrorBoundary from "./AppErrorBoundary";
import CommandPalette from "./CommandPalette";
import { PageLoader } from "./ui";
import { useSelector, useDispatch } from "react-redux";
import { supabase } from "../utils/api";
import { clearUser } from "../store";
import { prefetchRoute } from "../pages/lazy";
import useBackendHealth from "../utils/useBackendHealth";
import toast from "react-hot-toast";
import {
  LayoutDashboard,
  Upload,
  FileText,
  Gauge,
  Settings,
  LogOut,
  ChevronLeft,
  ChevronRight,
  Menu,
  Search,
  ChevronDown,
} from "lucide-react";

const NAV_GROUPS = [
  {
    label: "Workspace",
    items: [
      { to: "/dashboard", icon: LayoutDashboard, label: "Dashboard", hint: "Overview of all analyses" },
      { to: "/upload", icon: Upload, label: "Analyze file", hint: "Upload a dataset for AI scoring", auditor: true },
      { to: "/reports", icon: FileText, label: "Reports", hint: "PDF forensic reports" },
    ],
  },
  {
    label: "Insights",
    items: [{ to: "/performance", icon: Gauge, label: "Model performance", hint: "Accuracy & system metrics" }],
  },
  {
    label: "Admin",
    admin: true,
    items: [{ to: "/admin", icon: Settings, label: "Admin panel", hint: "Users, models, logs, backups" }],
  },
];

// Title + description shown in the top bar for each route.
const ROUTE_META = [
  { match: "/dashboard", title: "Dashboard" },
  { match: "/upload", title: "Analyze file" },
  { match: "/reports", title: "Reports" },
  { match: "/performance", title: "Model performance" },
  { match: "/admin", title: "Admin panel" },
  { match: "/analysis", title: "Analysis results", parent: { to: "/dashboard", label: "Dashboard" } },
  { match: "/graph", title: "Network trace", parent: { to: "/dashboard", label: "Dashboard" } },
];

const STORAGE_KEY = "dg.sidebar.collapsed";
const readCollapsed = () => {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false; // storage blocked (private mode) — just start expanded
  }
};

const ROLE_STYLE = {
  admin: "text-fuchsia-300 bg-fuchsia-500/10 border-fuchsia-500/25",
  auditor: "text-sky-300 bg-sky-500/10 border-sky-500/25",
  analyst: "text-slate-300 bg-slate-500/10 border-slate-500/25",
};

/** One sidebar link. When the sidebar is collapsed (desktop) only the icon is shown, with a hover label. */
function NavItem({ to, icon: Icon, label, hint, collapsed }) {
  return (
    <NavLink
      to={to}
      aria-label={label}
      onMouseEnter={() => prefetchRoute(to)}
      onFocus={() => prefetchRoute(to)}
      className={({ isActive }) =>
        `sidebar-link group ${isActive ? "active" : ""} ${collapsed ? "md:justify-center md:px-0" : ""}`
      }
    >
      <Icon className="w-[18px] h-[18px] flex-shrink-0" />
      <span className={`truncate ${collapsed ? "md:hidden" : ""}`}>{label}</span>
      {collapsed && (
        <span className="pointer-events-none absolute left-full ml-3 hidden md:group-hover:block whitespace-nowrap rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 shadow-xl z-50">
          <span className="block text-xs font-semibold text-slate-100">{label}</span>
          {hint && <span className="block text-[10px] text-slate-500">{hint}</span>}
        </span>
      )}
    </NavLink>
  );
}

function Logo({ small = false }) {
  return (
    <div
      className={`${small ? "w-8 h-8 rounded-lg" : "w-9 h-9 rounded-xl"} flex-shrink-0 flex items-center justify-center bg-gradient-to-br from-sky-400 to-indigo-500 shadow-lg shadow-sky-500/25`}
    >
      <svg viewBox="0 0 24 24" className={small ? "w-4 h-4" : "w-5 h-5"} fill="none" stroke="white" strokeWidth="2.2" strokeLinejoin="round">
        <path d="M12 3l7.5 2.8v5.6c0 4.6-3.2 8.6-7.5 9.9-4.3-1.3-7.5-5.3-7.5-9.9V5.8z" />
        <path d="M8.8 12.2l2.2 2.2 4.3-4.5" strokeLinecap="round" />
      </svg>
    </div>
  );
}

function HealthDot({ status }) {
  const map = {
    ok: { c: "bg-emerald-400 animate-pulse-ring", t: "All systems online", tc: "text-emerald-300" },
    degraded: { c: "bg-amber-400", t: "Backend slow to respond", tc: "text-amber-300" },
    down: { c: "bg-red-500", t: "Backend offline", tc: "text-red-300" },
    unknown: { c: "bg-slate-500", t: "Checking connection…", tc: "text-slate-400" },
  };
  const m = map[status] || map.unknown;
  return (
    <span
      className="hidden sm:inline-flex items-center gap-2 text-[11px] font-medium px-2.5 py-1 rounded-full border border-slate-800 bg-slate-900/80"
      title={m.t}
    >
      <i className={`w-2 h-2 rounded-full ${m.c}`} />
      <span className={m.tc}>{status === "ok" ? "Online" : status === "down" ? "Offline" : status === "degraded" ? "Slow" : "…"}</span>
    </span>
  );
}

function UserMenu({ user, role, onLogout }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [open]);
  const name = user?.email?.split("@")[0] || "User";
  return (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-2 rounded-xl pl-1 pr-2 py-1 hover:bg-slate-800/80 transition-colors"
      >
        <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-slate-700 to-slate-800 border border-slate-700 flex items-center justify-center text-xs font-bold text-sky-300 uppercase">
          {name[0]}
        </span>
        <span className="hidden lg:block text-left">
          <span className="block text-xs font-semibold text-slate-200 max-w-[140px] truncate">{name}</span>
          <span className="block text-[10px] text-slate-500 capitalize">{role}</span>
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-500 hidden lg:block" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 mt-2 w-64 rounded-2xl border border-slate-700 bg-slate-900/95 backdrop-blur-xl shadow-2xl shadow-black/50 p-2 z-50 scale-in">
          <div className="px-3 py-2.5">
            <p className="text-sm font-semibold text-white truncate">{user?.email}</p>
            <span className={`chip mt-1.5 capitalize ${ROLE_STYLE[role] || ROLE_STYLE.analyst}`}>{role}</span>
            <p className="text-[11px] text-slate-500 mt-2 leading-snug">
              {role === "admin"
                ? "Full access: analyses, reports and administration."
                : role === "auditor"
                  ? "Can upload files and generate reports."
                  : "View-only access to results and reports."}
            </p>
          </div>
          <div className="h-px bg-slate-800 my-1" />
          <button
            role="menuitem"
            type="button"
            onClick={onLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm text-slate-300 hover:text-red-300 hover:bg-red-500/10 transition-colors"
          >
            <LogOut className="w-4 h-4" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export default function Layout() {
  const { user, role } = useSelector((s) => s.auth);
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const health = useBackendHealth();

  // desktop: collapse to an icon rail (remembered between visits)   mobile: slide-in drawer
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, collapsed ? "1" : "0");
    } catch {
      /* ignore */
    }
    // Let charts / canvases re-measure once the width animation has finished.
    const t = setTimeout(() => window.dispatchEvent(new Event("resize")), 260);
    return () => clearTimeout(t);
  }, [collapsed]);

  // the drawer closes whenever you navigate
  useEffect(() => setMobileOpen(false), [pathname]);

  // keyboard: Esc closes the drawer, "[" toggles the sidebar, Ctrl/⌘+K opens quick search
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      if (e.key === "Escape") setMobileOpen(false);
      const el = e.target;
      const typing = el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
      if (e.key === "[" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        setCollapsed((c) => !c);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    dispatch(clearUser());
    navigate("/login");
    toast.success("Signed out");
  };

  const canUpload = ["admin", "auditor"].includes(role);
  const groups = NAV_GROUPS.filter((g) => !g.admin || role === "admin").map((g) => ({
    ...g,
    items: g.items.filter((i) => !i.auditor || canUpload),
  }));
  const meta = ROUTE_META.find((m) => pathname.startsWith(m.match)) || { title: "DeepGuard" };
  const hideWhenCollapsed = collapsed ? "md:hidden" : "";

  return (
    <div className="flex h-screen overflow-hidden">
      {/* mobile: dim the page behind the open drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm md:hidden fade-in" onClick={() => setMobileOpen(false)} aria-hidden="true" />
      )}

      {/* ── Sidebar ── */}
      <aside
        id="app-sidebar"
        className={[
          "z-40 flex flex-col flex-shrink-0 bg-slate-950/95 md:bg-slate-950/60 backdrop-blur-xl border-r border-slate-800/80",
          "fixed inset-y-0 left-0 w-64 transition-transform duration-200 ease-out",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
          "md:relative md:translate-x-0 md:transition-[width] md:duration-200",
          collapsed ? "md:w-[4.5rem]" : "md:w-64",
        ].join(" ")}
      >
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          aria-controls="app-sidebar"
          title={collapsed ? "Expand sidebar  ( [ )" : "Collapse sidebar  ( [ )"}
          className="hidden md:flex absolute -right-3 top-[22px] z-50 w-6 h-6 items-center justify-center rounded-full bg-slate-900 border border-slate-700 text-slate-400 hover:text-white hover:bg-sky-600 hover:border-sky-500 shadow-md transition-colors"
        >
          {collapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
        </button>

        {/* Logo */}
        <div className={`h-16 flex items-center px-5 border-b border-slate-800/80 ${collapsed ? "md:px-0 md:justify-center" : ""}`}>
          <div className={`flex items-center gap-3 ${collapsed ? "md:justify-center" : ""}`}>
            <Logo />
            <div className={hideWhenCollapsed}>
              <p className="font-bold text-white text-[15px] leading-none tracking-tight">DeepGuard</p>
              <p className="text-[11px] text-slate-500 mt-1">AI Financial Forensics</p>
            </div>
          </div>
        </div>

        {/* Quick search */}
        <div className={`px-3 pt-4 ${collapsed ? "md:px-2" : ""}`}>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className={`w-full flex items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-900/70 hover:border-slate-700 hover:bg-slate-900 text-slate-500 text-xs px-3 py-2 transition-colors ${collapsed ? "md:justify-center md:px-0" : ""}`}
            aria-label="Quick search (Ctrl+K)"
            title="Quick search (Ctrl+K)"
          >
            <Search className="w-4 h-4 flex-shrink-0" />
            <span className={`flex-1 text-left ${hideWhenCollapsed}`}>Search…</span>
            <span className={`kbd ${hideWhenCollapsed}`}>Ctrl K</span>
          </button>
        </div>

        {/* Nav */}
        <nav className={`flex-1 px-3 py-4 space-y-5 overflow-y-auto ${collapsed ? "md:overflow-visible" : ""}`}>
          {groups.map((g) => (
            <div key={g.label} className="space-y-1">
              <p className={`eyebrow px-3 mb-2 ${hideWhenCollapsed}`}>{g.label}</p>
              {collapsed && <div className="hidden md:block h-px bg-slate-800/80 mx-2 mb-2" />}
              {g.items.map((item) => (
                <NavItem key={item.to} {...item} collapsed={collapsed} />
              ))}
            </div>
          ))}
        </nav>

        {/* Footer */}
        <div className={`p-3 border-t border-slate-800/80 ${hideWhenCollapsed}`}>
          <div className="rounded-xl border border-slate-800 bg-gradient-to-br from-slate-900 to-slate-950 p-3">
            <p className="text-[11px] font-semibold text-slate-300">Detection pipeline</p>
            <p className="text-[10px] text-slate-500 mt-0.5 leading-snug">
              Autoencoder → XGBoost · Isolation Forest · SHAP explanations
            </p>
          </div>
        </div>
      </aside>

      {/* ── Main ── */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 flex-shrink-0 flex items-center gap-3 px-4 sm:px-6 border-b border-slate-800/80 bg-slate-950/60 backdrop-blur-xl relative z-20">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open menu"
            aria-expanded={mobileOpen}
            aria-controls="app-sidebar"
            className="md:hidden icon-btn -ml-1"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="md:hidden">
            <Logo small />
          </div>

          <nav aria-label="Breadcrumb" className="flex items-center gap-2 min-w-0 text-sm">
            {meta.parent && (
              <>
                <button onClick={() => navigate(meta.parent.to)} className="hidden sm:inline text-slate-500 hover:text-slate-200 transition-colors">
                  {meta.parent.label}
                </button>
                <ChevronRight className="hidden sm:inline w-3.5 h-3.5 text-slate-700" />
              </>
            )}
            <span className="font-semibold text-slate-100 truncate">{meta.title}</span>
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <button type="button" onClick={() => setPaletteOpen(true)} className="icon-btn md:hidden" aria-label="Quick search">
              <Search className="w-4 h-4" />
            </button>
            <HealthDot status={health} />
            <div className="w-px h-6 bg-slate-800 mx-1 hidden sm:block" />
            <UserMenu user={user} role={role} onLogout={handleLogout} />
          </div>
        </header>

        {health === "down" && (
          <div className="px-4 sm:px-6 py-2 text-xs bg-red-500/10 border-b border-red-500/20 text-red-200 flex items-center gap-2">
            <i className="w-1.5 h-1.5 rounded-full bg-red-400" />
            The DeepGuard backend is not reachable right now — data on screen may be out of date. It will reconnect automatically.
          </div>
        )}

        <main className="flex-1 overflow-y-auto relative">
          <AppErrorBoundary>
            <Suspense fallback={<PageLoader />}>
              <Outlet />
            </Suspense>
          </AppErrorBoundary>
        </main>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} groups={groups} onLogout={handleLogout} />
    </div>
  );
}
