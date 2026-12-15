import type { ChartLook } from "./settings";

export type Theme = "dark" | "light";

// teaktree design tokens, copied from the teaktree app (color-tokens.css,
// dashboard theme) so the terminal looks like the same family. Names match
// the app's tokens. Each becomes a CSS variable (--shell, --panel-header ...)
// and the chart canvas reads the same values.
export interface Tokens {
  background: string; // chart ground
  shell: string; // top bar, rail, status bar
  panel: string; // menus, dialogs, search results
  "panel-header": string; // dialog title bars, selected chips
  "layer-hover": string;
  "border-subtle": string;
  "border-strong": string;
  "text-primary": string;
  "text-secondary": string;
  "text-helper": string;
  "text-on-color": string;
  "brand-mark": string; // logo green
  link: string; // selection and focus
  up: string;
  down: string;
  grid: string;
  "selection-fill": string;
  amber: string;
  violet: string;
}

export const THEMES: Record<Theme, Tokens> = {
  dark: {
    background: "#0d0d0d", // ac-gray-100
    shell: "#1e1e1e", // ac-gray-90
    panel: "#1e1e1e",
    "panel-header": "#2c2c2c", // ac-gray-80
    "layer-hover": "#2c2c2c",
    "border-subtle": "#383838", // ac-gray-75
    "border-strong": "#66666b", // ac-gray-60
    "text-primary": "#f3f2f6", // ac-gray-10
    "text-secondary": "#a8a8ac", // ac-gray-40
    "text-helper": "#8b8b8f", // ac-gray-50
    "text-on-color": "#ffffff",
    "brand-mark": "#0f6b3a", // ac-green-80
    link: "#4aa8e8", // ac-blue-40
    up: "#2ec76a", // ac-green-40
    down: "#f87171", // ac-red-40
    grid: "#181818",
    "selection-fill": "rgba(74, 168, 232, 0.12)",
    amber: "#e6a700",
    violet: "#a78bfa",
  },
  light: {
    background: "#f3f2ee", // ac-warm-10
    shell: "#f7f6f3", // ac-warm-05
    panel: "#ffffff",
    "panel-header": "#ebeae5", // ac-warm-20
    "layer-hover": "#ebeae5",
    "border-subtle": "#d6d5cf", // ac-warm-30
    "border-strong": "#b5b4ad", // ac-warm-40
    "text-primary": "#1c1c1a", // ac-warm-100
    "text-secondary": "#4f4e4b", // ac-warm-80
    "text-helper": "#63625e", // ac-warm-70
    "text-on-color": "#ffffff",
    "brand-mark": "#0f6b3a",
    link: "#0a67a6", // ac-blue-70
    up: "#17734a", // ac-green-70
    down: "#b8321c", // ac-red-70
    grid: "#e9e8e3",
    "selection-fill": "rgba(10, 103, 166, 0.10)",
    amber: "#a86b00",
    violet: "#6d4fc2",
  },
};

/** The six drawing colours, in key order 1–6. */
export function drawingPalette(t: Tokens) {
  return {
    default: t["text-primary"],
    blue: t.link,
    green: t.up,
    red: t.down,
    amber: t.amber,
    violet: t.violet,
  };
}

/** The colours the chart paints with: the trader's own (Settings), else the theme's. */
export interface ChartColors {
  up: string;
  down: string;
  line: string;
  background: string;
  /** null = no grid lines. */
  grid: string | null;
}

export function chartColors(theme: Theme, look: ChartLook): ChartColors {
  const t = THEMES[theme];
  return {
    up: look.up ?? t.up,
    down: look.down ?? t.down,
    line: look.line ?? t.link,
    background: look.background ?? t.background,
    grid: look.grid ? t.grid : null,
  };
}
