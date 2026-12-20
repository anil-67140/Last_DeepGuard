// Light / dark theme. The choice ("light" | "dark" | "system") is remembered in localStorage.
// index.html applies it before the app loads, so there is never a flash of the wrong theme.
import { useEffect, useState } from "react";

const KEY = "dg.theme";
const listeners = new Set();

export function getThemePref() {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" || v === "system" ? v : "system";
  } catch {
    return "system";
  }
}

const systemTheme = () =>
  window.matchMedia?.("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";

export const resolveTheme = (pref) =>
  pref === "system" ? systemTheme() : pref;

function apply(pref) {
  const theme = resolveTheme(pref);
  document.documentElement.classList.toggle("light", theme === "light");
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme === "light" ? "#f5f6f8" : "#0a0d14");
  listeners.forEach((fn) => fn(theme, pref));
}

export function setThemePref(pref) {
  try {
    localStorage.setItem(KEY, pref);
  } catch {
    /* storage blocked — still switch for this visit */
  }
  apply(pref);
}

if (typeof window !== "undefined") {
  // the page and the stored choice must agree from the very first render
  apply(getThemePref());
  // a choice made in another tab applies here too
  window.addEventListener("storage", (e) => {
    if (e.key === KEY || e.key === null) apply(getThemePref());
  });
}

// follow the OS setting live when the user chose "system"
if (typeof window !== "undefined" && window.matchMedia) {
  window
    .matchMedia("(prefers-color-scheme: light)")
    .addEventListener?.(
      "change",
      () => getThemePref() === "system" && apply("system"),
    );
}

/** [theme ("light"|"dark"), pref ("light"|"dark"|"system"), setPref] */
export function useTheme() {
  const [state, setState] = useState(() => ({
    pref: getThemePref(),
    theme: resolveTheme(getThemePref()),
  }));
  useEffect(() => {
    const fn = (theme, pref) => setState({ theme, pref });
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, []);
  return [state.theme, state.pref, setThemePref];
}

/** Read a CSS variable's current value (for canvas libraries that need real colours). */
export const cssVar = (name) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();
