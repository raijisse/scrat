import { useEffect } from "react";
import { useTheme, type Theme } from "../../utils/theme";

/** Fond de page de chaque thème (--bg-primary), pour la barre d'état. */
export const THEME_COLORS: Record<Theme, string> = { halo: "#F2F0F7", geek: "#0F0C18" };

/**
 * index.html pose deux theme-color selon le thème du SYSTÈME (avant le JS).
 * Le thème de l'app est un choix de l'utilisateur, indépendant : une fois
 * monté, on aligne les deux balises sur lui, sinon la barre d'état d'un iPhone
 * en clair restait claire sur l'app en sombre.
 */
export function useThemeColorMeta(): void {
  const [theme] = useTheme();
  useEffect(() => {
    const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
    metas.forEach((m) => m.setAttribute("content", THEME_COLORS[theme]));
  }, [theme]);
}
