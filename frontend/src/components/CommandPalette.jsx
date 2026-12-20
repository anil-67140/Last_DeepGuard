import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CornerDownLeft, Loader2 } from "lucide-react";
import { IconSearch, IconSheet, IconSignOut, IconSun, IconMoon } from "./icons";
import { setThemePref } from "../utils/theme";
import { uploadAPI } from "../utils/api";
import { prefetchRoute } from "../pages/lazy";
import { timeAgo } from "./ui";

/**
 * Ctrl/⌘+K quick search: jump to any page or open a past analysis by file name.
 * Analyses are fetched once when the palette is first opened (not on every page load).
 */
export default function CommandPalette({ open, onClose, groups, onLogout }) {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [jobs, setJobs] = useState(null); // null = not loaded yet
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setQ("");
    setActive(0);
    setTimeout(() => inputRef.current?.focus(), 0);
    if (jobs === null) {
      uploadAPI
        .getJobs()
        .then((r) => setJobs(Array.isArray(r.data) ? r.data : []))
        .catch(() => setJobs([]));
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = useMemo(() => {
    const term = q.trim().toLowerCase();
    const pages = groups.flatMap((g) =>
      g.items.map((i) => ({
        id: `p:${i.to}`,
        section: "Pages",
        icon: i.icon,
        title: i.label,
        sub: i.hint,
        run: () => navigate(i.to),
        hover: () => prefetchRoute(i.to),
      })),
    );
    const analyses = (jobs || [])
      .filter((j) => j.status === "completed")
      .map((j) => ({
        id: `j:${j.jobId}`,
        section: "Analyses",
        icon: IconSheet,
        title: j.originalName || j.jobId,
        sub: `${Number(j.totalTransactions || 0).toLocaleString()} tx · ${Number(j.flaggedCount || 0).toLocaleString()} flagged · ${timeAgo(j.createdAt)}`,
        run: () => navigate(`/analysis/${j.jobId}`),
        hover: () => prefetchRoute("/analysis"),
      }));
    const actions = [
      {
        id: "a:light",
        section: "Preferences",
        icon: IconSun,
        title: "Light theme",
        run: () => setThemePref("light"),
      },
      {
        id: "a:dark",
        section: "Preferences",
        icon: IconMoon,
        title: "Dark theme",
        run: () => setThemePref("dark"),
      },
      {
        id: "a:logout",
        section: "Account",
        icon: IconSignOut,
        title: "Sign out",
        run: onLogout,
      },
    ];
    const all = [...pages, ...analyses, ...actions];
    if (!term) return [...pages, ...analyses.slice(0, 6), ...actions];
    return all
      .filter((i) => `${i.title} ${i.sub || ""}`.toLowerCase().includes(term))
      .slice(0, 30);
  }, [q, jobs, groups, navigate, onLogout]);

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-idx="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!open) return null;

  const run = (item) => {
    onClose();
    item?.run();
  };
  const onKey = (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(items[active]);
    } else if (e.key === "Escape") {
      onClose();
    }
  };

  let lastSection = null;
  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center p-4 pt-[12vh] bg-black/50 fade-in"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick search"
        className="w-full max-w-xl rounded-xl border border-slate-700 bg-slate-900 shadow-2xl shadow-black/30 overflow-hidden scale-in"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 border-b border-slate-700">
          <IconSearch className="w-4 h-4 text-slate-500" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKey}
            placeholder="Search pages and analyses…"
            className="flex-1 bg-transparent py-4 text-sm text-white placeholder-slate-500 focus:outline-none"
            aria-label="Search"
          />
          <span className="kbd">Esc</span>
        </div>
        <div ref={listRef} className="max-h-[50vh] overflow-y-auto p-2">
          {jobs === null && (
            <p className="flex items-center gap-2 text-xs text-slate-500 px-3 py-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading analyses…
            </p>
          )}
          {items.length === 0 && (
            <p className="text-sm text-slate-500 text-center py-10">
              No results for “{q}”
            </p>
          )}
          {items.map((item, idx) => {
            const header = item.section !== lastSection ? item.section : null;
            lastSection = item.section;
            const Icon = item.icon;
            return (
              <div key={item.id}>
                {header && <p className="eyebrow px-3 pt-3 pb-1.5">{header}</p>}
                <button
                  type="button"
                  data-idx={idx}
                  onMouseMove={() => {
                    if (active !== idx) setActive(idx);
                    item.hover?.();
                  }}
                  onClick={() => run(item)}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left transition-colors ${idx === active ? "bg-slate-800" : ""}`}
                >
                  <Icon
                    className={`w-[18px] h-[18px] flex-shrink-0 ${idx === active ? "text-white" : "text-slate-500"}`}
                  />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm text-slate-100 truncate">
                      {item.title}
                    </span>
                    {item.sub && (
                      <span className="block text-[11px] text-slate-500 truncate">
                        {item.sub}
                      </span>
                    )}
                  </span>
                  {idx === active && (
                    <CornerDownLeft className="w-3.5 h-3.5 text-slate-500" />
                  )}
                </button>
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-4 px-4 py-2.5 border-t border-slate-700 text-[11px] text-slate-500">
          <span className="flex items-center gap-1">
            <span className="kbd">↑</span>
            <span className="kbd">↓</span> navigate
          </span>
          <span className="flex items-center gap-1">
            <span className="kbd">Enter</span> open
          </span>
          <span className="flex items-center gap-1 ml-auto">
            <span className="kbd">Ctrl K</span> toggle
          </span>
        </div>
      </div>
    </div>
  );
}
