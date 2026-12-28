import { useEffect, useState } from "react";
import axios from "axios";

const API = import.meta.env.VITE_API_URL || "http://localhost:4000/api";
const EVERY_MS = 30000;
const DOWN_EVERY_MS = 5000;
const SLOW_MS = 2500;

/**
 * Light connection check against the backend's public /health endpoint.
 * Returns "unknown" | "ok" | "degraded" (answered, but slowly) | "down".
 * Re-checks at once when any API call can't reach the server, and every 5 s until it is back.
 * Only polls while the tab is visible, and re-checks as soon as the tab comes back or the browser goes online.
 */
export default function useBackendHealth() {
  const [status, setStatus] = useState("unknown");

  useEffect(() => {
    let alive = true;
    let timer;
    let down = false;
    const check = async () => {
      clearTimeout(timer);
      if (document.visibilityState === "visible") {
        const t0 = performance.now();
        try {
          await axios.get(`${API}/health`, { timeout: 8000 });
          down = false;
          if (alive)
            setStatus(performance.now() - t0 > SLOW_MS ? "degraded" : "ok");
        } catch (e) {
          down = !e.response;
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
      clearTimeout(timer); // two checks can overlap; keep one timer
      if (alive) timer = setTimeout(check, down ? DOWN_EVERY_MS : EVERY_MS);
    };
    const onOffline = () => alive && setStatus("down");
    const onWake = () => document.visibilityState === "visible" && check();
    check();
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", check);
    window.addEventListener("dg:network-error", check);
    window.addEventListener("offline", onOffline);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", check);
      window.removeEventListener("dg:network-error", check);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  return status;
}
