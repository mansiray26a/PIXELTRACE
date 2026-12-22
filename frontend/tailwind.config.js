/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        obsidian: "var(--obsidian)",
        charcoal: "var(--surface-secondary)",
        burgundy: "var(--accent-burgundy)",
        crimson: "var(--accent-crimson)",
        "crimson-dark": "var(--accent-crimson-dark)",
        "crimson-hover": "var(--accent-hover)",
        "rose-muted": "var(--text-muted)",
        "burgundy-border": "var(--border)",
      },
    },
  },
  plugins: [],
};
