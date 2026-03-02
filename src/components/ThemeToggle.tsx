import { useState, useEffect } from "react";
import "./ThemeToggle.css";

type Theme = "midnight" | "charcoal" | "paper";

const THEMES: { id: Theme; label: string }[] = [
  { id: "midnight", label: "M" },
  { id: "charcoal", label: "C" },
  { id: "paper", label: "P" },
];

function getStoredTheme(): Theme {
  const stored = localStorage.getItem("ascent-theme");
  if (stored === "midnight" || stored === "charcoal" || stored === "paper") return stored;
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
