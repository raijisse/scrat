import { useEffect, useState } from "react";
import { applyTheme, getStoredTheme, setStoredTheme, type Theme } from "../utils/theme";
import "./ThemeToggle.css";

const LABELS: Record<Theme, string> = {
  halo: "☀ Halo",
  geek: "▲ Geek",
};

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => getStoredTheme());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const toggle = () => {
    const next: Theme = theme === "halo" ? "geek" : "halo";
    setStoredTheme(next);
    setTheme(next);
  };

  return (
    <button
      className="theme-toggle"
      onClick={toggle}
      title={`Thème actuel : ${theme}. Clique pour basculer.`}
    >
      {LABELS[theme]}
    </button>
  );
}

// Backward-compat export used by App.tsx during boot
export { getStoredTheme };
