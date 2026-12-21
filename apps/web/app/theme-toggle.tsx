"use client";

import { Moon, Sun } from "lucide-react";

export function ThemeToggle() {
  function toggle() {
    const root = document.documentElement;
    const current = root.dataset.theme ?? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const next = current === "dark" ? "light" : "dark";
    root.dataset.themeChanging = "";
    root.dataset.theme = next;
    requestAnimationFrame(() => requestAnimationFrame(() => { delete root.dataset.themeChanging; }));
    try { localStorage.setItem("krikbuzz.theme", next); } catch { /* The choice still applies to this page. */ }
  }

  return <button type="button" aria-label="Toggle light and dark mode" title="Toggle light and dark mode" className="action-secondary theme-button size-11" onClick={toggle}>
    <Moon className="theme-moon" size={18} aria-hidden="true" />
    <Sun className="theme-sun" size={18} aria-hidden="true" />
  </button>;
}
