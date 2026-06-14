import { useTheme, getStoredTheme, type Theme } from "../utils/theme";
import "./ThemeToggle.css";

// Icon-only in the compact sidebar header slot; the labelled control lives in Settings.
const ICONS: Record<Theme, string> = {
  halo: "☀",
  geek: "☾",
};

export function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  const toggle = () => setTheme(theme === "halo" ? "geek" : "halo");

  return (
    <button
      className="theme-toggle"
      onClick={toggle}
      aria-label={`Thème : ${theme}. Cliquer pour basculer.`}
      title={`Thème actuel : ${theme}. Clique pour basculer.`}
    >
      {ICONS[theme]}
    </button>
  );
}

// Backward-compat export used by App.tsx during boot
export { getStoredTheme };
