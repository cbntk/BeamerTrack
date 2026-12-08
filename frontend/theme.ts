import { onLanguageChange, tr } from "./i18n";
import { el, icon } from "./layout";
import "./theme.css";

const modes = ["system", "dark", "light"] as const;
type ThemePreference = typeof modes[number];
const storageKey = "beamertrack.theme";
const labels = { system: "System", dark: "Dark", light: "Light" };
const symbols = { system: "system", dark: "moon", light: "sun" } as const;
let mode: ThemePreference = "system";

function applyTheme() {
  const preferred = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  const effective = mode === "system" ? preferred : mode;
  document.documentElement.dataset.theme = effective;
  const control = el<HTMLButtonElement>("theme-control");
  const label = tr("Theme: {title} · Click to change", { title: tr(labels[mode]) });
  control.title = label;
  control.setAttribute("aria-label", label);
  control.innerHTML = icon(symbols[mode]);
}

function setTheme(next: ThemePreference) {
  mode = next;
  applyTheme();
  try { localStorage.setItem(storageKey, mode); } catch { /* Session-only preference. */ }
}

export function resetTheme() { setTheme("system"); }

export function initTheme() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === "dark" || saved === "light") mode = saved;
  } catch { /* Use the system theme when storage is unavailable. */ }
  applyTheme();
  onLanguageChange(applyTheme);
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
  el("theme-control").addEventListener("click", () => {
    const order: readonly ThemePreference[] = window.matchMedia("(prefers-color-scheme: dark)").matches
      ? ["system", "light", "dark"] : modes;
    setTheme(order[(order.indexOf(mode) + 1) % order.length]);
  });
}
