import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Garde-fous sur le rendu mobile.
 *
 * Deux bugs de la refonte ont motivé ce fichier, et tous deux étaient invisibles
 * au code comme aux tests :
 *
 *  1. Une redéfinition de `.compte-detail-geo-grid` posée APRÈS sa media query,
 *     à spécificité égale : l'ordre source tranche, la règle de bureau écrasait
 *     la règle mobile à toutes les largeurs. La grille restait à deux colonnes
 *     sur un téléphone, avec une carte du monde réduite à 188px.
 *  2. Des colonnes à largeur fixe ajoutées à la ligne de compte sans point de
 *     rupture : à 375px il restait 323px utiles pour 367px de colonnes. Le nom
 *     du compte tombait à 0px de large et la colonne de métriques débordait de
 *     32px, coupée net.
 *
 * Aucun des deux ne se voit dans un rendu jsdom, qui ne calcule pas de layout.
 * On vérifie donc la SOURCE : l'ordre des règles et l'existence des points de
 * rupture. C'est grossier, mais ça attrape exactement ce qui est passé.
 */

const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");

describe("cascade — une media query ne doit jamais être écrasée par une règle postérieure", () => {
  it.each([
    ["components/patrimoine/geo.css", ".geo-grid"],
  ])("%s : la dernière déclaration de %s est bien dans une media query", (file, selector) => {
    const css = read(file);
    // Toutes les positions où ce sélecteur ouvre un bloc.
    const positions = [...css.matchAll(new RegExp(`\\${selector}\\s*\\{`, "g"))].map((m) => m.index!);
    expect(positions.length).toBeGreaterThan(0);

    const last = positions[positions.length - 1];
    // Profondeur d'accolades avant cette position : 0 = au premier niveau,
    // donc hors de toute media query. Si la DERNIÈRE occurrence est au premier
    // niveau alors qu'une media query en contient une autre, elle l'écrase.
    const before = css.slice(0, last);
    const depth = (before.match(/\{/g) ?? []).length - (before.match(/\}/g) ?? []).length;

    const inMediaQuery = positions.some((p) => {
      const b = css.slice(0, p);
      return (b.match(/\{/g) ?? []).length - (b.match(/\}/g) ?? []).length > 0;
    });

    if (inMediaQuery) {
      expect(
        depth,
        `${selector} est redéfini au premier niveau APRÈS sa media query dans ${file} : ` +
        `à spécificité égale la règle de bureau gagne à toutes les largeurs, y compris mobile.`,
      ).toBeGreaterThan(0);
    }
  });
});

describe("points de rupture — pages Patrimoine et fiche compte", () => {
  it("patrimoine.css a son palier téléphone (< 600 px) : formulaires en une colonne, en-tête de groupe compact", () => {
    const css = read("components/patrimoine/patrimoine.css");
    expect(css).toMatch(/@media\s*\(max-width:\s*599px\)/);
    const mobile = css.slice(css.indexOf("@media (max-width: 599px)"));
    for (const sel of [".pat-row2", ".pat-group-head", ".pat-group-desc"]) {
      expect(mobile, `${sel} doit être repris sous 600 px`).toContain(sel);
    }
  });
});
