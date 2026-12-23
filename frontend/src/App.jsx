import { useEffect, Suspense } from "react";
import { Routes, Route, Navigate, useNavigate } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import { supabase, fetchRole } from "./utils/api";
import { setUser, clearUser, setAuthReady, store } from "./store";
import { can } from "./utils/permissions";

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
} = pages;

function ProtectedRoute({ children, adminOnly = false, permission = null }) {
  const { user, role, ready } = useSelector((s) => s.auth);
  // Wait for the stored session to be restored before deciding — otherwise every page refresh
  // redirects to /login (and /admin to /dashboard) before the user/role have loaded.
  if (!ready) return <PageLoader full />;
  if (!user) return <Navigate to="/login" replace />;
  if (adminOnly && role !== "admin")
    return <Navigate to="/dashboard" replace />;
  // FR-17: each role only reaches the pages its permissions allow
  if (permission && !can(role, permission))
    return <Navigate to="/dashboard" replace />;
  return children;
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
      let role = null;
      try {
        role = await fetchRole(session.access_token);
      } catch {
        /* backend down: fall back to least privilege */
      }
      const prev = store.getState().auth;
      if (!role && prev.user?.id === session.user?.id) role = prev.role;
      dispatch(setUser({ user: session.user, session, role })); // role from the profiles table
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
              <Layout />
            </ProtectedRoute>
          }
        >
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<DashboardPage />} />
          <Route
            path="upload"
            element={
              <ProtectedRoute permission="analysis:upload">
                <UploadPage />
              </ProtectedRoute>
            }
          />
          <Route path="analysis/:jobId" element={<AnalysisPage />} />
          <Route path="graph/:transactionId" element={<GraphPage />} />
          <Route path="cases" element={<CasesPage />} />
          <Route path="accounts/:account" element={<AccountPage />} />
          <Route path="reports" element={<ReportsPage />} />
          <Route path="performance" element={<PerformancePage />} />
          <Route
            path="admin"
            element={
              <ProtectedRoute adminOnly>
                <AdminPage />
              </ProtectedRoute>
            }
          />
        </Route>

        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </Suspense>
  );
}
