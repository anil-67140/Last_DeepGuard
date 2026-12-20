/** @type {import('tailwindcss').Config} */
import colors from "tailwindcss/colors";

export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        // A deeper, slightly blue "ink" grey. Every page uses slate-* directly, so re-tuning it here
        // lifts the whole app to one consistent premium dark theme without touching page logic.
        slate: {
          50: "#f6f7fb",
          100: "#eceff6",
          200: "#d6dbe6",
          300: "#b3bbcc",
          400: "#8c95a9",
          500: "#646e84",
          600: "#3d4659",
          700: "#252d3d",
          800: "#161c29",
          900: "#0c111b",
          950: "#070a11",
        },
        brand: {
          50: "#ecfeff",
          100: "#cffafe",
          300: "#67e8f9",
          400: "#22d3ee",
          500: "#06b6d4",
          600: "#0891b2",
          700: "#0e7490",
          900: "#164e63",
        },
        surface: {
          900: "#0c111b",
          800: "#161c29",
          700: "#252d3d",
          600: "#3d4659",
        },
        sky: colors.sky,
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(56,189,248,.25), 0 8px 30px -8px rgba(56,189,248,.35)",
        card: "0 1px 0 0 rgba(255,255,255,.03) inset, 0 10px 30px -12px rgba(0,0,0,.6)",
      },
      keyframes: {
        "pulse-ring": {
          "0%": { boxShadow: "0 0 0 0 rgba(52,211,153,.55)" },
          "100%": { boxShadow: "0 0 0 6px rgba(52,211,153,0)" },
        },
      },
      animation: {
        "pulse-ring": "pulse-ring 1.6s ease-out infinite",
      },
    },
  },
  plugins: [],
};
