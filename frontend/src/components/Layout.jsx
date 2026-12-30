import { Suspense, useEffect, useState, useRef } from "react";
import { Outlet, NavLink, useNavigate, useLocation } from "react-router-dom";
import AppErrorBoundary from "./AppErrorBoundary";
import CommandPalette from "./CommandPalette";
import { PageLoader } from "./ui";
import { useSelector, useDispatch } from "react-redux";
import { supabase, caseAPI, clearViewedOrg, leaveOrgView } from "../utils/api";
import { clearUser } from "../store";
import { prefetchRoute } from "../pages/lazy";
import useBackendHealth from "../utils/useBackendHealth";
import toast from "react-hot-toast";
import { ChevronLeft, ChevronRight, ChevronDown, Eye } from "lucide-react";
import {
  BrandMark,
  IconOverview,
  IconIntake,
  IconReport,
  IconPrecision,
  IconControls,
  IconSearch,
  IconSignOut,
  IconMenu,
  IconSun,
  IconMoon,
  IconMonitor,
  IconCases,
  IconOrgs,
  IconTransfers,
} from "./icons";
import { useTheme } from "../utils/theme";
import { canAuth, ROLE_LABELS } from "../utils/permissions";

const NAV_GROUPS = [
  {
    label: "Workspace",
    items: [
      {
        to: "/dashboard",
        icon: IconOverview,
        label: "Dashboard",
        hint: "Overview of your organization's analyses",
        org: true,
      },
      {
        to: "/upload",
        icon: IconIntake,
        label: "Analyze file",
        hint: "Upload a dataset for AI scoring",
        permission: "analysis:upload",
      },
      {
        to: "/cases",
        icon: IconCases,
        label: "Cases",
        hint: "Review flagged transactions",
        badge: "cases",
        permission: "cases:view",
      },
      {
        to: "/accounts",
        icon: IconTransfers,
        label: "Risky accounts",
        hint: "Accounts ranked by risk score",
        permission: "cases:view",
      },
      {
        to: "/reports",
        icon: IconReport,
        label: "Reports",
        hint: "PDF forensic reports",
        org: true,
      },
    ],
  },
  {
    label: "Insights",
    items: [
      {
        to: "/performance",
        icon: IconPrecision,
        label: "Model performance",
        hint: "Accuracy & system metrics",
        org: true,
      },
    ],
  },
  {
    label: "Admin",
    admin: true,
    items: [
      {
        to: "/admin",
        icon: IconControls,
        label: "Admin panel",
        hint: "Users, models, logs, backups",
      },
    ],
  },
  {
    label: "Platform",
    items: [
      {
        to: "/platform",
        icon: IconOrgs,
        label: "Organizations",
        hint: "Manage organizations and see their work",
        permission: "platform:orgs",
      },
    ],
  },
];

// Title + description shown in the top bar for each route.
const ROUTE_META = [
  { match: "/dashboard", title: "Dashboard" },
  { match: "/upload", title: "Analyze file" },
  { match: "/reports", title: "Reports" },
  { match: "/cases", title: "Cases" },
  {
    match: "/accounts/",
    title: "Account profile",
    parent: { to: "/accounts", label: "Risky accounts" },
  },
  { match: "/accounts", title: "Risky accounts" },
  { match: "/performance", title: "Model performance" },
  { match: "/admin", title: "Admin panel" },
  { match: "/platform", title: "Organizations" },
  {
    match: "/analysis",
    title: "Analysis results",
    parent: { to: "/dashboard", label: "Dashboard" },
  },
  {
    match: "/graph",
    title: "Network trace",
    parent: { to: "/dashboard", label: "Dashboard" },
  },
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
  superadmin: "text-amber-300 bg-amber-500/10 border-amber-500/25",
};

/** One sidebar link. When the sidebar is collapsed (desktop) only the icon is shown, with a hover label. */
function NavItem({ to, icon: Icon, label, hint, collapsed, count }) {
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
      <Icon className="w-5 h-5 flex-shrink-0" />
      <span className={`truncate ${collapsed ? "md:hidden" : ""}`}>
        {label}
      </span>
      {count > 0 && (
        <span
          className={`ml-auto rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 px-1.5 text-[10px] font-semibold tabular-nums ${collapsed ? "md:absolute md:top-0.5 md:right-1 md:ml-0" : ""}`}
          title={`${count.toLocaleString()} flagged transaction(s) waiting for review`}
        >
          {count > 999 ? `${Math.floor(count / 1000)}k` : count}
        </span>
      )}
      {collapsed && (
        <span className="pointer-events-none absolute left-full ml-3 hidden md:group-hover:block whitespace-nowrap rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 shadow-xl z-50">
          <span className="block text-xs font-semibold text-slate-100">
            {label}
          </span>
          {hint && (
            <span className="block text-[10px] text-slate-500">{hint}</span>
          )}
        </span>
      )}
    </NavLink>
  );
}

function Logo({ small = false }) {
  return (
    <BrandMark className={`${small ? "w-7 h-7" : "w-8 h-8"} flex-shrink-0`} />
  );
}

const THEME_OPTIONS = [
  { value: "light", label: "Light", Icon: IconSun },
  { value: "dark", label: "Dark", Icon: IconMoon },
  { value: "system", label: "System", Icon: IconMonitor },
];

/** One-click light/dark switch for the top bar. */
function ThemeToggle() {
  const [theme, , setPref] = useTheme();
  const next = theme === "light" ? "dark" : "light";
  return (
    <button
      type="button"
      onClick={() => setPref(next)}
      className="icon-btn"
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
    >
      {theme === "light" ? (
        <IconMoon className="w-[18px] h-[18px]" />
      ) : (
        <IconSun className="w-[18px] h-[18px]" />
      )}
    </button>
  );
}

function HealthDot({ status }) {
  const map = {
    ok: {
      c: "bg-emerald-400 animate-pulse-ring",
      t: "All systems online",
      tc: "text-emerald-300",
    },
    degraded: {
      c: "bg-amber-400",
      t: "Backend slow to respond",
      tc: "text-amber-300",
    },
    down: { c: "bg-red-500", t: "Backend offline", tc: "text-red-300" },
    unknown: {
      c: "bg-slate-500",
      t: "Checking connection…",
      tc: "text-slate-400",
    },
  };
  const m = map[status] || map.unknown;
  return (
    <span
      className="hidden sm:inline-flex items-center gap-2 text-xs font-medium px-2.5 py-1 rounded-md border border-slate-700 bg-slate-900"
      title={m.t}
    >
      <i className={`w-2 h-2 rounded-full ${m.c}`} />
      <span className={m.tc}>
        {status === "ok"
          ? "Online"
          : status === "down"
            ? "Offline"
            : status === "degraded"
              ? "Slow"
              : "…"}
      </span>
    </span>
  );
}

function UserMenu({ user, role: orgRole, superadmin, viewing, organization, onLogout }) {
  const role = viewing ? null : orgRole; // the read-only role while viewing is not the account's own role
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
        className="flex items-center gap-2 rounded-lg pl-1 pr-2 py-1 hover:bg-slate-800 transition-colors"
      >
        <span className="w-8 h-8 rounded-full bg-slate-800 border border-slate-600 flex items-center justify-center text-xs font-semibold text-slate-200 uppercase">
          {name[0]}
        </span>
        <span className="hidden lg:block text-left">
          <span className="block text-xs font-semibold text-slate-200 max-w-[140px] truncate">
            {name}
          </span>
          <span className="block text-[10px] text-slate-500 capitalize max-w-[140px] truncate">
            {role || (superadmin ? "Superadmin" : "No organization")}
          </span>
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-500 hidden lg:block" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-64 rounded-xl border border-slate-700 bg-slate-900 shadow-xl shadow-black/20 p-2 z-50 scale-in"
        >
          <div className="px-3 py-2.5">
            <p className="text-sm font-semibold text-white truncate">
              {user?.email}
            </p>
            {organization?.name && (
              <p className="text-xs text-slate-400 mt-1 truncate" title={organization.name}>
                {organization.name}
              </p>
            )}
            <div className="flex flex-wrap gap-1.5 mt-1.5">
              {role && (
                <span className={`chip capitalize ${ROLE_STYLE[role] || ROLE_STYLE.analyst}`}>{role}</span>
              )}
              {superadmin && <span className={`chip ${ROLE_STYLE.superadmin}`}>Superadmin</span>}
            </div>
            <p className="text-[11px] text-slate-500 mt-2 leading-snug">
              {role ? ROLE_LABELS[role] : superadmin ? ROLE_LABELS.superadmin : ""}
              {role && superadmin ? ` ${ROLE_LABELS.superadmin}` : ""}
            </p>
          </div>
          <div className="h-px bg-slate-700 my-1" />
          <ThemeChooser />
          <div className="h-px bg-slate-700 my-1" />
          <button
            role="menuitem"
            type="button"
            onClick={onLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-slate-300 hover:text-red-300 hover:bg-red-500/10 transition-colors"
          >
            <IconSignOut className="w-4 h-4" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

function ThemeChooser() {
  const [, pref, setPref] = useTheme();
  return (
    <div className="px-3 py-2">
      <p className="text-xs text-slate-500 mb-1.5">Appearance</p>
      <div className="segmented !grid grid-cols-3 w-full">
        {THEME_OPTIONS.map(({ value, label, Icon }) => (
          <button
            key={value}
            type="button"
            aria-pressed={pref === value}
            onClick={() => setPref(value)}
            className="min-w-0 !px-1 inline-flex items-center justify-center gap-1"
          >
            <Icon className="w-3.5 h-3.5" /> {label}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function Layout() {
  const auth = useSelector((s) => s.auth);
  const { user, role, superadmin, viewing, organization } = auth;
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // "waiting for review" badge on Cases — refreshed every minute and on every page change
  const [caseCount, setCaseCount] = useState(0);
  useEffect(() => {
    let live = true;
    if (!role) return; // no organization (e.g. a platform superadmin): there is no case queue
    const load = () =>
      caseAPI
        .summary()
        .then((r) => live && setCaseCount(r.data?.untriaged || 0))
        .catch(() => {});
    load();
    const t = setInterval(load, 60000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [pathname, role]);
  const health = useBackendHealth();
  // The backend came back: pages showing "Can't reach the server" (LoadError) load again by themselves.
  const wasDown = useRef(false);
  useEffect(() => {
    if (health === "down") wasDown.current = true;
    else if (wasDown.current && health !== "unknown") {
      wasDown.current = false;
      window.dispatchEvent(new Event("dg:backend-up"));
    }
  }, [health]);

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
      const typing =
        el &&
        (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
      if (e.key === "[" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        setCollapsed((c) => !c);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    clearViewedOrg();
    dispatch(clearUser());
    navigate("/login");
    toast.success("Signed out");
  };

  const groups = NAV_GROUPS.filter((g) => !g.admin || role === "admin" || superadmin)
    .map((g) => ({
      ...g,
      items: g.items.filter(
        (i) => (!i.permission || canAuth(auth, i.permission)) && (!i.org || !!role),
      ),
    }))
    .filter((g) => g.items.length > 0);
  const meta = ROUTE_META.find((m) => pathname.startsWith(m.match)) || {
    title: "DeepGuard",
  };
  const hideWhenCollapsed = collapsed ? "md:hidden" : "";

  return (
    <div className="flex h-screen overflow-hidden">
      {/* mobile: dim the page behind the open drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm md:hidden fade-in"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* ── Sidebar ── */}
      <aside
        id="app-sidebar"
        className={[
          "z-40 flex flex-col flex-shrink-0 bg-slate-900 border-r border-slate-700",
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
          title={
            collapsed ? "Expand sidebar  ( [ )" : "Collapse sidebar  ( [ )"
          }
          className="hidden md:flex absolute -right-3 top-[22px] z-50 w-6 h-6 items-center justify-center rounded-full bg-slate-900 border border-slate-600 text-slate-400 hover:text-white hover:border-slate-500 transition-colors"
        >
          {collapsed ? (
            <ChevronRight className="w-3.5 h-3.5" />
          ) : (
            <ChevronLeft className="w-3.5 h-3.5" />
          )}
        </button>

        {/* Logo */}
        <div
          className={`h-16 flex items-center px-5 border-b border-slate-700 ${collapsed ? "md:px-0 md:justify-center" : ""}`}
        >
          <div
            className={`flex items-center gap-3 ${collapsed ? "md:justify-center" : ""}`}
          >
            <Logo />
            <div className={hideWhenCollapsed}>
              <p className="font-semibold text-white text-[15px] leading-none">
                DeepGuard
              </p>
              <p
                className="text-[11px] text-slate-500 mt-1 max-w-[150px] truncate"
                title={organization?.name || undefined}
              >
                {organization?.name || (superadmin ? "Platform console" : "AML investigation")}
              </p>
            </div>
          </div>
        </div>

        {/* Quick search */}
        <div className={`px-3 pt-4 ${collapsed ? "md:px-2" : ""}`}>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className={`w-full flex items-center gap-2.5 rounded-lg border border-slate-700 bg-slate-950 hover:border-slate-600 text-slate-500 text-[13px] px-3 py-2 transition-colors ${collapsed ? "md:justify-center md:px-0" : ""}`}
            aria-label="Quick search (Ctrl+K)"
            title="Quick search (Ctrl+K)"
          >
            <IconSearch className="w-4 h-4 flex-shrink-0" />
            <span className={`flex-1 text-left ${hideWhenCollapsed}`}>
              Search…
            </span>
            <span className={`kbd ${hideWhenCollapsed}`}>Ctrl K</span>
          </button>
        </div>

        {/* Nav */}
        <nav
          className={`flex-1 px-3 py-4 space-y-5 overflow-y-auto ${collapsed ? "md:overflow-visible" : ""}`}
        >
          {groups.map((g) => (
            <div key={g.label} className="space-y-1">
              <p className={`eyebrow px-3 mb-2 ${hideWhenCollapsed}`}>
                {g.label}
              </p>
              {collapsed && (
                <div className="hidden md:block h-px bg-slate-700 mx-2 mb-2" />
              )}
              {g.items.map((item) => (
                <NavItem
                  key={item.to}
                  {...item}
                  collapsed={collapsed}
                  count={item.badge === "cases" ? caseCount : 0}
                />
              ))}
            </div>
          ))}
        </nav>

        {/* Footer: theme */}
        <div className={`p-3 border-t border-slate-700 ${hideWhenCollapsed}`}>
          <ThemeChooser />
        </div>
      </aside>

      {/* ── Main ── */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 flex-shrink-0 flex items-center gap-3 px-4 sm:px-6 border-b border-slate-700 bg-slate-900 relative z-20">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open menu"
            aria-expanded={mobileOpen}
            aria-controls="app-sidebar"
            className="md:hidden icon-btn -ml-1"
          >
            <IconMenu className="w-5 h-5" />
          </button>
          <div className="md:hidden">
            <Logo small />
          </div>

          <nav
            aria-label="Breadcrumb"
            className="flex items-center gap-2 min-w-0 text-sm"
          >
            {meta.parent && (
              <>
                <button
                  onClick={() => navigate(meta.parent.to)}
                  className="hidden sm:inline text-slate-500 hover:text-slate-200 transition-colors"
                >
                  {meta.parent.label}
                </button>
                <ChevronRight className="hidden sm:inline w-3.5 h-3.5 text-slate-500" />
              </>
            )}
            <span className="font-semibold text-slate-100 truncate">
              {meta.title}
            </span>
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="icon-btn md:hidden"
              aria-label="Quick search"
            >
              <IconSearch className="w-4 h-4" />
            </button>
            <HealthDot status={health} />
            <ThemeToggle />
            <div className="w-px h-6 bg-slate-700 mx-1 hidden sm:block" />
            <UserMenu
              user={user}
              role={role}
              superadmin={superadmin}
              viewing={viewing}
              organization={organization}
              onLogout={handleLogout}
            />
          </div>
        </header>

        {viewing && (
          <div
            role="status"
            className="px-4 sm:px-6 py-2 text-xs bg-amber-500/10 border-b border-amber-500/25 text-amber-200 flex items-center gap-2 flex-wrap"
          >
            <Eye className="w-3.5 h-3.5 flex-shrink-0" />
            <span className="flex-1 min-w-0">
              You are viewing <strong className="font-semibold">{organization?.name}</strong> as superadmin. Only this
              organization's data is shown, and you cannot change it.
            </span>
            <button type="button" className="font-semibold underline" onClick={() => leaveOrgView()}>
              Stop viewing
            </button>
          </div>
        )}

        {health === "down" && (
          <div className="px-4 sm:px-6 py-2 text-xs bg-red-500/10 border-b border-red-500/20 text-red-300 flex items-center gap-2">
            <i className="w-1.5 h-1.5 rounded-full bg-red-400" />
            The DeepGuard backend is not reachable right now — data on screen
            may be out of date. It will reconnect automatically.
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

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        groups={groups}
        onLogout={handleLogout}
      />
    </div>
  );
}
