import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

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

describe("balise viewport — pas de zoom de Safari iOS à l'ouverture d'une feuille", () => {
  // Une page plus large que l'écran est réduite par iOS (shrink-to-fit) ; au
  // focus d'un champ à 16 px, Safari la ramène à 100 % et le zoom reste après
  // la fermeture de la feuille (signalé sur iPhone, 04/12/2026).
  const viewport = () => read("../index.html").match(/<meta name="viewport" content="([^"]*)"/)?.[1] ?? "";

  it("interdit la réduction automatique d'une page trop large", () => {
    expect(viewport()).toContain("shrink-to-fit=no");
  });

  it("laisse le zoom aux doigts (WCAG 1.4.4)", () => {
    expect(viewport()).not.toMatch(/maximum-scale|user-scalable=no/);
  });
});

describe("320 px — les rangées de boutons passent à la ligne au lieu d'élargir la page", () => {
  // Une page plus large que l'écran est réduite par iOS (voir la balise
  // viewport) ou défile de côté. Mesuré sur la démo à 320 px (iPhone en
  // « Texte plus grand ») : « Opération » et « Supprimer » sortaient de l'écran.
  const phoneBlock = (css: string, selector: string) => {
    const media = css.slice(css.indexOf("@media (max-width: 599px)"));
    const at = media.indexOf(`${selector} {`);
    return at < 0 ? "" : media.slice(at, media.indexOf("}", at));
  };

  it.each([
    ["components/patrimoine/patrimoine.css", ".acct-head-actions"],
    ["components/settings/settings-panels.css", ".profiles-actions"],
  ])("%s : %s passe à la ligne sous 600 px", (file, selector) => {
    expect(phoneBlock(read(file), selector)).toMatch(/flex-wrap:\s*wrap/);
  });
});

describe("feuille au clavier — jamais plus haute que la partie visible de l'écran", () => {
  // iOS fait glisser la vue quand un champ est focalisé sous l'écran (feuille
  // encore en train de monter) : 92vh moins le clavier ne tient plus. La hauteur
  // maximale suit la hauteur visible posée par Sheet.tsx (--sheet-vh).
  it("Sheet.css : sous 600 px, max-height de .ui-sheet part de --sheet-vh", () => {
    const css = read("components/ui/Sheet.css");
    const media = css.slice(css.indexOf("@media (max-width: 599px)"));
    const at = media.indexOf(".ui-sheet {");
    const block = media.slice(at, media.indexOf("}", at));
    expect(block).toMatch(/max-height:[^;]*var\(--sheet-vh/);
  });
});

describe("champs au doigt — jamais sous 16 px à l'écran, quelle que soit la taille d'interface", () => {
  // Safari iOS zoome au focus d'un champ dont le texte fait moins de 16 px à
  // l'écran, et le zoom reste après la fermeture. La taille d'interface Compact
  // pose zoom: 0.92 sur body : un champ à 16 px s'affichait à 14,72 px (iPhone,
  // confirmé le 07/12/2026 : le zoom disparaît en repassant en Normal).
  it("styles.css : --fs-input-touch compense --ui-zoom, sans descendre sous 16 px", () => {
    expect(read("styles.css")).toMatch(/--fs-input-touch:\s*max\(16px,\s*calc\(16px\s*\/\s*var\(--ui-zoom\)\)\)/);
  });

  const SRC = resolve(__dirname, "..");
  const cssFiles = (dir: string, out: string[] = []): string[] => {
    for (const name of readdirSync(dir)) {
      if (name === "__harness__" || name === "node_modules") continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) cssFiles(p, out);
      else if (name.endsWith(".css")) out.push(p);
    }
    return out;
  };
  /** Règles à plat (sélecteur, corps), en notant si elles sont sous (pointer: coarse). */
  const rules = (file: string) => {
    const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const out: { selector: string; body: string; coarse: boolean }[] = [];
    const stack: string[] = [];
    let start = 0;
    for (let i = 0; i < css.length; i++) {
      if (css[i] === "{") {
        stack.push(css.slice(start, i).trim());
        start = i + 1;
      } else if (css[i] === "}") {
        const prelude = stack.pop() ?? "";
        if (!prelude.startsWith("@")) {
          out.push({ selector: prelude, body: css.slice(start, i), coarse: stack.some((p) => /pointer:\s*coarse/.test(p)) });
        }
        start = i + 1;
      }
    }
    return out;
  };
  /** Le dernier maillon du sélecteur vise un champ de saisie (pas un pseudo-élément). */
  const targetsField = (part: string) => {
    const last = part.trim().split(/\s*[\s>+~]\s*/).pop() ?? "";
    return !last.includes("::") && (/^(input|select|textarea)\b/.test(last) || /\.[\w-]*-input(?![\w-])/.test(last));
  };
  /** Police réduite : jeton s ou m, ou héritée du parent (texte d'interface). */
  const smallFont = (body: string) =>
    /font-size:\s*(var\(--fs-(s|m)\)|inherit)/.test(body) || (/font:\s*inherit/.test(body) && !/font-size:/.test(body));

  /** Sélecteurs d'une liste, sans couper dans les parenthèses (:where(a, b)). */
  const parts = (selector: string) => {
    const out: string[] = [];
    let depth = 0;
    let from = 0;
    for (let i = 0; i < selector.length; i++) {
      if (selector[i] === "(") depth++;
      else if (selector[i] === ")") depth--;
      else if (selector[i] === "," && depth === 0) {
        out.push(selector.slice(from, i));
        from = i + 1;
      }
    }
    return [...out, selector.slice(from)];
  };
  /** :where(…) ne change ni la cible ni la spécificité : on le retire pour comparer. */
  const norm = (s: string) =>
    s.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, "").trim().replace(/\s+/g, " ");

  it("tout champ à police réduite reprend --fs-input-touch au doigt", () => {
    const all = cssFiles(SRC).flatMap((f) => rules(f).map((r) => ({ ...r, file: relative(SRC, f) })));
    const touchSized = new Set(
      all
        .filter((r) => r.coarse && /font-size:\s*var\(--fs-input-touch\)/.test(r.body))
        .flatMap((r) => parts(r.selector).map(norm)),
    );
    const bad = all
      .filter((r) => !r.coarse && smallFont(r.body))
      .flatMap((r) => parts(r.selector).filter(targetsField).map((p) => ({ file: r.file, part: norm(p) })))
      .filter(({ part }) => !touchSized.has(part))
      .map(({ file, part }) => `${file}: ${part}`);
    expect(bad).toEqual([]);
  });
});
