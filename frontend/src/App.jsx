import { useEffect, Suspense } from "react";
import { Routes, Route, Navigate, useNavigate } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import { supabase, fetchAccess, clearViewedOrg } from "./utils/api";
import { setUser, clearUser, setAuthReady, store } from "./store";
import { canAuth } from "./utils/permissions";

import Layout from "./components/Layout";
import { PageLoader } from "./components/ui";
import { pages } from "./pages/lazy";

const {
  LoginPage,
  DashboardPage,
  UploadPage,
  AnalysisPage,
  GraphPage,
  ReportsPage,
  PerformancePage,
  AdminPage,
  CasesPage,
  AccountPage,
  AccountsPage,
  PlatformPage,
  OrgActivityPage,
  NoOrganizationPage,
} = pages;

// Where "home" is: the dashboard for members of an organization, the Organizations console for a superadmin who is in
// no organization.
const homeFor = (auth) => (!auth.role && auth.superadmin ? "/platform" : "/dashboard");

function ProtectedRoute({ children, adminOnly = false, permission = null, org = false }) {
  const auth = useSelector((s) => s.auth);
  const { user, role, ready, superadmin } = auth;
  // Wait for the stored session to be restored before deciding — otherwise every page refresh
  // redirects to /login (and /admin to /dashboard) before the user/role have loaded.
  if (!ready) return <PageLoader full />;
  if (!user) return <Navigate to="/login" replace />;
  // the organization's admin, or the platform superadmin (for the shared parts: model settings, queue, backups)
  if (adminOnly && role !== "admin" && !superadmin) return <Navigate to={homeFor(auth)} replace />;
  // FR-17: each role only reaches the pages its permissions allow
  if (permission && !canAuth(auth, permission)) return <Navigate to={homeFor(auth)} replace />;
  // pages that show an organization's data
  if (org && !role) return <Navigate to={homeFor(auth)} replace />;
  return children;
}

/** Signed in, but in no organization (or a suspended one) and not a superadmin: explain instead of empty pages. */
function OrgGate({ children }) {
  const { role, superadmin, accessKnown } = useSelector((s) => s.auth);
  if (accessKnown && !role && !superadmin) return <NoOrganizationPage />;
  return children;
}

function Home() {
  const auth = useSelector((s) => s.auth);
  return <Navigate to={homeFor(auth)} replace />;
}

// FR-3: end the session after a period of inactivity (default 30 min, VITE_IDLE_TIMEOUT_MIN to change).
const IDLE_MS =
  (parseInt(import.meta.env.VITE_IDLE_TIMEOUT_MIN, 10) || 30) * 60 * 1000;

function useIdleLogout(active) {
  useEffect(() => {
    if (!active) return;
    let timer;
    let last = 0;
    const expire = () => {
      supabase.auth.signOut();
    };
    const reset = () => {
      const now = Date.now();
      if (now - last < 1000) return; // throttle noisy events
      last = now;
      clearTimeout(timer);
      timer = setTimeout(expire, IDLE_MS);
    };
    const events = [
      "mousemove",
      "mousedown",
      "keydown",
      "scroll",
      "touchstart",
      "click",
    ];
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [active]);
}

export default function App() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const loggedIn = useSelector((s) => !!s.auth.user);
  useIdleLogout(loggedIn);

  useEffect(() => {
    // Restore session on mount
    // Supabase re-fires SIGNED_IN when the tab regains focus. Re-checking the role then is fine, but if the backend
    // is momentarily unreachable we keep the role we already had for the same user instead of silently demoting
    // an admin/auditor to "analyst" (their menu items used to vanish until a reload).
    const applySession = async (session) => {
      let access = null;
      try {
        access = await fetchAccess(session.access_token);
      } catch {
        /* backend down */
      }
      const prev = store.getState().auth;
      if (!access && prev.user?.id === session.user?.id)
        access = { role: prev.role, superadmin: prev.superadmin, viewing: prev.viewing, organization: prev.organization };
      // organization + role from the backend; backend unreachable on first load → no access until it answers
      // backend unreachable on the first load: access stays unknown (pages show their own "can't reach" state)
      dispatch(setUser({ user: session.user, session, access }));
    };

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) applySession(session);
      else dispatch(setAuthReady());
    });

    // Listen for auth changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" && session) {
        setTimeout(() => applySession(session), 0); // don't await Supabase/network calls inside this callback
      } else if (event === "SIGNED_OUT") {
        clearViewedOrg();
        dispatch(clearUser());
        navigate("/login");
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  return (
    <Suspense fallback={<PageLoader full />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />

        <Route
          path="/"
          element={
            <ProtectedRoute>
              <OrgGate>
                <Layout />
              </OrgGate>
            </ProtectedRoute>
          }
        >
          <Route index element={<Home />} />
          <Route
            path="dashboard"
            element={
              <ProtectedRoute org>
                <DashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="upload"
            element={
              <ProtectedRoute permission="analysis:upload">
                <UploadPage />
              </ProtectedRoute>
            }
          />
          <Route path="analysis/:jobId" element={<ProtectedRoute org><AnalysisPage /></ProtectedRoute>} />
          <Route path="graph/:transactionId" element={<ProtectedRoute org><GraphPage /></ProtectedRoute>} />
          <Route path="cases" element={<ProtectedRoute org><CasesPage /></ProtectedRoute>} />
          <Route path="accounts" element={<ProtectedRoute org><AccountsPage /></ProtectedRoute>} />
          <Route path="accounts/:account" element={<ProtectedRoute org><AccountPage /></ProtectedRoute>} />
          <Route path="reports" element={<ProtectedRoute org><ReportsPage /></ProtectedRoute>} />
          <Route path="performance" element={<ProtectedRoute org><PerformancePage /></ProtectedRoute>} />
          <Route
            path="platform"
            element={
              <ProtectedRoute permission="platform:orgs">
                <PlatformPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="platform/:orgId"
            element={
              <ProtectedRoute permission="platform:orgs">
                <OrgActivityPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="admin"
            element={
              <ProtectedRoute adminOnly>
                <AdminPage />
              </ProtectedRoute>
            }
          />
        </Route>

        <Route path="*" element={<Home />} />
      </Routes>
    </Suspense>
  );
}
