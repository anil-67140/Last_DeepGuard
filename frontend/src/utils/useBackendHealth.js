import { useEffect, useState } from "react";
import axios from "axios";

const API = import.meta.env.VITE_API_URL || "http://localhost:4000/api";
const EVERY_MS = 30000;
const SLOW_MS = 2500;

/**
 * Light connection check against the backend's public /health endpoint.
 * Returns "unknown" | "ok" | "degraded" (answered, but slowly) | "down".
 * Only polls while the tab is visible, and re-checks as soon as the tab comes back or the browser goes online.
 */
export default function useBackendHealth() {
  const [status, setStatus] = useState("unknown");

  useEffect(() => {
    let alive = true;
    let timer;
    const check = async () => {
      clearTimeout(timer);
      if (document.visibilityState === "visible") {
        const t0 = performance.now();
        try {
          await axios.get(`${API}/health`, { timeout: 8000 });
          if (alive)
            setStatus(performance.now() - t0 > SLOW_MS ? "degraded" : "ok");
        } catch (e) {
          // 429 = rate-limited: the server is up, just busy
          if (alive)
            setStatus(
              e.response
                ? e.response.status === 429
                  ? "degraded"
                  : "ok"
                : "down",
            );
        }
      }
      if (alive) timer = setTimeout(check, EVERY_MS);
    };
    const onOffline = () => alive && setStatus("down");
    const onWake = () => document.visibilityState === "visible" && check();
    check();
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", check);
    window.addEventListener("offline", onOffline);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", check);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  return status;
}
