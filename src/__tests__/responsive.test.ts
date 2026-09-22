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
    ["pages/ComptesDetailPage.css", ".compte-detail-geo-grid"],
    ["pages/ComptesDetailPage.css", ".compte-detail-cols"],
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

describe("points de rupture — toute colonne à largeur fixe doit en avoir un", () => {
  it("AccountRow.css dégraisse la ligne sous 700px", () => {
    const css = read("components/AccountRow.css");
    // La ligne empile des flex-basis fixes : sans point de rupture, elle
    // déborde dès 375px.
    expect(css).toMatch(/@media\s*\(max-width:\s*700px\)/);
    // Les trois colonnes ajoutées par la refonte doivent y disparaître.
    const mobile = css.slice(css.indexOf("@media (max-width: 700px)"));
    for (const sel of [".account-row-heads", ".account-row-spark", ".account-row-weight"]) {
      expect(mobile, `${sel} doit être masqué sous 700px`).toContain(sel);
    }
  });

  it("aucune colonne de la ligne ne dépasse ce qu'un écran de 375px peut porter", () => {
    const css = read("components/AccountRow.css");
    // Somme des flex-basis fixes déclarés hors media query, pastille et
    // gouttières comprises. 375 - 28 (padding du contenu) - 24 (padding de la
    // ligne) = 323px utiles, dont il faut laisser de quoi lire un nom.
    const base = css.slice(0, css.indexOf("@media"));
    const fixed = [...base.matchAll(/flex:\s*0\s+0\s+(\d+)px/g)].map((m) => Number(m[1]));
    const total = fixed.reduce((s, n) => s + n, 0);
    // On ne teste pas que ça tient : on teste qu'on SAIT que ça ne tient pas,
    // et donc qu'un point de rupture est obligatoire. Si un jour la somme passe
    // sous 200px, ce test doit être revu plutôt que supprimé.
    expect(total).toBeGreaterThan(200);
    expect(css).toMatch(/@media\s*\(max-width:\s*700px\)/);
  });
});
