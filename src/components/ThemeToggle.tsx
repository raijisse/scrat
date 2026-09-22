import { useTheme, getStoredTheme, type Theme } from "../utils/theme";
import "./ThemeToggle.css";
import { Icon, type IconName } from "./icons/Icon";

// Icône seule dans l'en-tête compact de la sidebar ; le contrôle libellé est
// dans Réglages. Les glyphes ☀ / ☾ héritaient de la police et de sa chasse,
// donc ne s'alignaient sur rien.
const ICONS: Record<Theme, IconName> = {
  halo: "sun",
  geek: "moon",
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
      <Icon name={ICONS[theme]} />
    </button>
  );
}

// Backward-compat export used by App.tsx during boot
export { getStoredTheme };
