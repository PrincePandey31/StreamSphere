import type { Config } from "tailwindcss";
export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: { extend: { colors: { ink: "#0a0c16", panel: "#141827", accent: "#9b8aff" } } },
  plugins: [],
} satisfies Config;
