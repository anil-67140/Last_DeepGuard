/** @type {import('tailwindcss').Config} */
import colors from "tailwindcss/colors";
import plugin from "tailwindcss/plugin";

/*
 * Light + dark themes from ONE set of class names.
 *
 * Every page uses classes like `bg-slate-900`, `text-slate-400`, `text-red-300`. Each of those colours is a CSS
 * variable here, and the variable has one value in dark mode (default) and another when <html> has class "light".
 *   - slate (the neutral greys) is a hand-tuned scale per theme: in light mode 950 = page background,
 *     900 = card (white), 100 = near-black text, so the same classes read correctly in both.
 *   - the accent colours mirror their light shades in light mode (300 → 700, 200 → 800 …) so "soft" text that
 *     is readable on dark stays readable on white. 500/600 stay the same (buttons, chart marks).
 *   - `white` means "strongest text colour", so `text-white` is near-black in light mode.
 */
const hex = (h) => {
  const n = parseInt(h.slice(1), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
};

const SLATE_DARK = {
  50: "#f6f7fb", 100: "#eceff6", 200: "#d6dbe6", 300: "#b3bbcc", 400: "#8c95a9", 500: "#646e84",
  600: "#3d4659", 700: "#252d3d", 800: "#161c29", 900: "#0f141f", 950: "#0a0d14",
};
const SLATE_LIGHT = {
  50: "#0c111d", 100: "#101828", 200: "#1d2939", 300: "#344054", 400: "#475467", 500: "#667085",
  600: "#cfd4dc", 700: "#e2e5ea", 800: "#eef0f3", 900: "#ffffff", 950: "#f5f6f8",
};
const ACCENTS = ["sky", "red", "amber", "emerald", "green", "blue", "purple", "violet", "fuchsia", "indigo", "orange", "yellow"];
const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const MIRROR = { 50: 950, 100: 900, 200: 800, 300: 700, 400: 600, 500: 500, 600: 600, 700: 300, 800: 200, 900: 100, 950: 50 };

const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;
const themed = (name) => Object.fromEntries(SHADES.map((s) => [s, v(`c-${name}-${s}`)]));

function themeVars() {
  const dark = { "--white": hex("#ffffff") };
  const light = { "--white": hex("#0c111d") };
  SHADES.forEach((s) => {
    dark[`--c-slate-${s}`] = hex(SLATE_DARK[s]);
    light[`--c-slate-${s}`] = hex(SLATE_LIGHT[s]);
    ACCENTS.forEach((a) => {
      dark[`--c-${a}-${s}`] = hex(colors[a][s]);
      light[`--c-${a}-${s}`] = hex(colors[a][MIRROR[s]]);
    });
  });
  return { dark, light };
}

export default {
  darkMode: ["class", "html:not(.light)"],
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        white: v("white"),
        slate: themed("slate"),
        ...Object.fromEntries(ACCENTS.map((a) => [a, themed(a)])),
        // fixed colours that must NOT change with the theme (text on solid buttons, switch knobs …)
        fixed: { white: "#ffffff", black: "#000000" },
        navy: { 600: "#13315c", 700: "#0b2545" },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
        serif: ['"Source Serif 4"', "Georgia", "serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
      },
      boxShadow: {
        card: "var(--shadow-card)",
      },
      keyframes: {
        "pulse-ring": {
          "0%": { boxShadow: "0 0 0 0 rgba(16,185,129,.5)" },
          "100%": { boxShadow: "0 0 0 6px rgba(16,185,129,0)" },
        },
      },
      animation: { "pulse-ring": "pulse-ring 1.6s ease-out infinite" },
    },
  },
  plugins: [
    plugin(({ addBase }) => {
      const { dark, light } = themeVars();
      addBase({ ":root": dark, "html.light": light });
    }),
  ],
};
