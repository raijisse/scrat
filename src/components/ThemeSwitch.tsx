import { useTheme } from "../utils/theme";
import "./ThemeSwitch.css";

export function ThemeSwitch() {
  const [theme, setTheme] = useTheme();
  const dark = theme === "geek";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Thème sombre"
      className={`theme-switch${dark ? " theme-switch-on" : ""}`}
      onClick={() => setTheme(dark ? "halo" : "geek")}
    >
      <span className="theme-switch-icon theme-switch-sun" aria-hidden>☀</span>
      <span className="theme-switch-icon theme-switch-moon" aria-hidden>☾</span>
      <span className="theme-switch-knob" />
    </button>
  );
}
