import { useState, useEffect } from "react";
import "./ThemeToggle.css";

export type Theme = "midnight" | "charcoal" | "ink";

export const THEMES: { id: Theme; label: string }[] = [
  { id: "midnight", label: "M" },
  { id: "charcoal", label: "C" },
  { id: "ink", label: "I" },
];

export function getStoredTheme(): Theme {
  const stored = localStorage.getItem("ascent-theme");
  if (THEMES.some((t) => t.id === stored)) return stored as Theme;
  return "midnight";
}

function applyTheme(theme: Theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("ascent-theme", theme);
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(getStoredTheme);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const cycle = () => {
    const idx = THEMES.findIndex((t) => t.id === theme);
    const next = THEMES[(idx + 1) % THEMES.length];
    setTheme(next.id);
  };

  return (
    <button className="theme-toggle" onClick={cycle} title={`Theme: ${theme}`}>
      {THEMES.find((t) => t.id === theme)?.label}
    </button>
  );
}
