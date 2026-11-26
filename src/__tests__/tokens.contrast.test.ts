import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Garde-fou de contraste sur la charte.
 *
 * L'app a déjà vécu avec des tokens illisibles pendant des mois sans que rien
 * ne le signale : --text-tertiary à 2.57:1, --section-immo à 2.12:1, une carte
 * blanche à 1.04:1 de son fond. Aucun test ne pouvait échouer, parce que rien
 * ne mesurait. Ce fichier mesure.
 *
 * Il lit les vraies valeurs de styles.css — pas une copie — et les compare aux
 * seuils WCAG applicables selon le RÔLE du token.
 */

const css = readFileSync(resolve(__dirname, "../styles.css"), "utf8");

/** Extrait le bloc de déclarations d'un sélecteur de thème. */
function themeBlock(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`sélecteur ${selector} introuvable`);
  let depth = 0;
  let i = css.indexOf("{", start);
  const open = i;
  for (; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) break;
  }
  const body = css.slice(open + 1, i);
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  // Un rôle posé sur un autre token du thème (--violet-ink: var(--violet-deep))
  // est mesuré sur sa valeur : on suit l'alias jusqu'à la couleur.
  for (const k of Object.keys(out)) {
    let v = out[k];
    for (let hop = 0, m; hop < 5 && (m = /^var\(--([\w-]+)\)$/.exec(v)); hop++) v = out[m[1]] ?? v;
    out[k] = v;
  }
  return out;
}

const HALO = themeBlock(':root,\n[data-theme="halo"]');
const GEEK = themeBlock('[data-theme="geek"]');

// ── Contraste WCAG 2.x ───────────────────────────────────────────────────────
const channel = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

function luminance(hex: string): number {
  const h = hex.trim().replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(h)) throw new Error(`couleur non hexadécimale : ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function ratio(a: string, b: string): number {
  const [la, lb] = [luminance(a), luminance(b)];
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** Le fond le plus exigeant d'un thème pour du texte : celui dont la luminance
 *  est la plus proche de celle du texte. En sombre c'est la surface la plus
 *  claire, en clair la plus sombre — c'est exactement ce qu'on oublie à la main. */
function hardestBackground(theme: Record<string, string>): string {
  const surfaces = ["bg-primary", "bg-card", "bg-elevated", "bg-soft", "bg-row-hover"]
    .map((k) => theme[k])
    .filter((v) => v?.startsWith("#"));
  const dark = luminance(theme["bg-primary"]) < 0.5;
  return surfaces.reduce((acc, s) =>
    (dark ? luminance(s) > luminance(acc) : luminance(s) < luminance(acc)) ? s : acc);
}

const THEMES: [string, Record<string, string>][] = [["halo", HALO], ["geek", GEEK]];

describe.each(THEMES)("charte — thème %s", (_theme, T) => {
  const worst = hardestBackground(T);

  it("le fond le plus exigeant est bien identifié", () => {
    expect(worst).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });

  // Texte courant : 4.5:1 sur le fond le plus exigeant du thème.
  it.each(["text-primary", "text-secondary", "text-tertiary", "text-bright"])(
    "--%s tient 4.5:1 sur le fond le plus exigeant",
    (token) => {
      const r = ratio(T[token], worst);
      expect(`${token} ${T[token]} sur ${worst} = ${r.toFixed(2)}:1`)
        .toBe(`${token} ${T[token]} sur ${worst} = ${r.toFixed(2)}:1`);
      expect(r).toBeGreaterThanOrEqual(4.5);
    },
  );

  // Performance et alertes : du texte, donc 4.5:1 — et pas seulement sur la
  // carte : les positions et l'indice géographique se posent sur le fond de
  // page, où le rouge tombait à 4.17:1.
  it.each(["green", "red", "amber", "violet"])("--%s tient 4.5:1 sur le fond le plus exigeant", (token) => {
    expect(ratio(T[token], worst)).toBeGreaterThanOrEqual(4.5);
  });

  // Graphiques (WCAG 1.4.11) : chaque couleur de donnée se détache de la carte.
  // Les anciens hex en dur (#00d4ff, #ffb300) tombaient à 1.8:1 sur blanc.
  const dataTokens = Object.keys(T).filter((k) => k.startsWith("data-"));
  // Seuls les tokens LUS restent : 2 catégorielles (dividendes, intérêts) et
  // 1 neutre. Les 6 autres catégorielles et la couche --data-<classe>
  // n'avaient aucun lecteur ; le poids géographique prend --seq-*.
  it("la palette de données ne garde que ce qui est lu", () => {
    expect(dataTokens.sort()).toEqual(["data-1", "data-2", "data-muted"]);
  });
  it.each(dataTokens)("--%s tient 3:1 sur --bg-card", (token) => {
    expect(ratio(T[token], T["bg-card"])).toBeGreaterThanOrEqual(3);
  });

  it("une seule échelle séquentielle : --seq-*", () => {
    expect(Object.keys(T).filter((k) => /seq-\d$/.test(k)).sort()).toEqual(
      ["seq-1", "seq-2", "seq-3", "seq-4", "seq-5", "seq-6"],
    );
  });

  it("--violet-on est lisible sur un aplat --violet", () => {
    expect(ratio(T["violet-on"], T["violet"])).toBeGreaterThanOrEqual(4.5);
  });

  // Le libellé d'un bouton primaire au survol (aplat --violet-lift).
  it("--violet-on reste lisible sur --violet-lift (survol du bouton primaire)", () => {
    expect(ratio(T["violet-on"], T["violet-lift"])).toBeGreaterThanOrEqual(4.5);
  });

  // Violet en texte sur son fond pâle (chip, avatar), posé sur la carte ou sur
  // l'élévation ; et le violet de survol d'un lien, sur la carte.
  it("--violet-ink tient 4.5:1 sur --violet-soft-bg", () => {
    for (const surface of [T["bg-card"], T["bg-elevated"]]) {
      expect(ratio(T["violet-ink"], over(T["violet-soft-bg"], surface))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("--violet-strong (survol d'un lien violet) tient 4.5:1 sur la carte", () => {
    expect(ratio(T["violet-strong"], T["bg-card"])).toBeGreaterThanOrEqual(4.5);
  });

  // Pastille et bouton survolé du bandeau « à classer » : #0a0a0f en dur sur
  // l'ambre du clair tombait à 3.41:1, en 10 px gras.
  it("--amber-on est lisible sur un aplat --amber (bandeau à classer)", () => {
    expect(ratio(T["amber-on"], T["amber"])).toBeGreaterThanOrEqual(4.5);
  });

  it("--red-on est lisible sur un aplat --red (bouton Supprimer)", () => {
    expect(ratio(T["red-on"], T["red"])).toBeGreaterThanOrEqual(4.5);
  });

  it("la carte se détache du fond", () => {
    // Pas un seuil WCAG — une exigence de la refonte. En dessous, la carte est
    // invisible et la hiérarchie repose sur une surface qu'on ne voit pas.
    expect(ratio(T["bg-card"], T["bg-primary"])).toBeGreaterThanOrEqual(1.06);
  });

  it("le survol d'une ligne se distingue de la carte", () => {
    expect(ratio(T["bg-row-hover"], T["bg-card"])).toBeGreaterThanOrEqual(1.06);
  });
});

// ── Tokens de la direction « premium » ───────────────────────────────────────
// Plusieurs fonds sont translucides en sombre (rgba) : on les compose sur la
// surface où ils se posent avant de mesurer, sinon le test ne mesure rien.
function rgba(value: string): [number, number, number, number] | null {
  const m = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/.exec(value.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] : null;
}

/** Couleur opaque d'un token posé sur `base` (hex tel quel, rgba composé). */
function over(value: string, base: string): string {
  const c = rgba(value);
  if (!c) return value;
  const b = base.replace("#", "");
  const [br, bg, bb] = [0, 2, 4].map((i) => parseInt(b.slice(i, i + 2), 16));
  const mix = (fg: number, bk: number) => Math.round(fg * c[3] + bk * (1 - c[3]));
  return "#" + [mix(c[0], br), mix(c[1], bg), mix(c[2], bb)].map((n) => n.toString(16).padStart(2, "0")).join("");
}

/** Arrêts d'un linear-gradient, dans l'ordre. */
function stops(gradient: string): string[] {
  return [...gradient.matchAll(/#[0-9A-Fa-f]{6}/g)].map((m) => m[0]);
}

describe.each(THEMES)("charte premium — thème %s", (_theme, T) => {
  // Le texte d'une chip de perf se pose sur son fond pâle, lui-même sur la carte
  // ou sur l'élévation (sombre) : on mesure sur les deux.
  it.each([
    ["green", "green-soft-bg"],
    ["red", "red-soft-bg"],
    ["amber", "amber-soft-bg"],
    ["violet", "violet-soft-bg"],
  ])("--%s tient 4.5:1 sur --%s (chip, tuile d'icône)", (fg, bg) => {
    for (const surface of [T["bg-card"], T["bg-elevated"]]) {
      expect(ratio(T[fg], over(T[bg], surface))).toBeGreaterThanOrEqual(4.5);
    }
  });

  // Le bloc d'action : titre, micro-label et sous-titre sont posés dans la
  // moitié haute-gauche du dégradé (arrêts 1 et 2) ; le coin bas-droit ne porte
  // que le bouton, qui a son propre fond.
  it("--cta-on et --cta-sub tiennent 4.5:1 sur la zone de texte de --cta-bg", () => {
    const [a, b] = stops(T["cta-bg"]);
    for (const s of [a, b]) {
      expect(ratio(T["cta-on"], s)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(over(T["cta-sub"], s), s)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("--cta-ink se lit sur un bouton --cta-on (« Commencer » du bloc d'action)", () => {
    expect(ratio(T["cta-ink"], T["cta-on"])).toBeGreaterThanOrEqual(4.5);
  });

  it("--cta-on reste lisible sur tout le dégradé (icône du bouton Point mobile)", () => {
    for (const s of stops(T["cta-bg"])) expect(ratio(T["cta-on"], s)).toBeGreaterThanOrEqual(4.5);
  });

  // L'icône d'une tuile de groupe (objet graphique, WCAG 1.4.11) : 3:1.
  it.each([1, 2, 3, 4, 5, 6])("--seq-on-%i se lit sur la tuile --seq-%i", (i) => {
    expect(ratio(T[`seq-on-${i}`], T[`seq-${i}`])).toBeGreaterThanOrEqual(3);
  });

  it("--seq-* descend du plus lourd au plus léger, à pas visible", () => {
    const seq = [1, 2, 3, 4, 5, 6].map((i) => T[`seq-${i}`]);
    for (let i = 0; i + 1 < seq.length; i++) expect(ratio(seq[i], seq[i + 1])).toBeGreaterThanOrEqual(1.15);
    expect(ratio(seq[0], T["bg-card"])).toBeGreaterThan(ratio(seq[5], T["bg-card"]));
  });

  // La ligne de valeur violette doit se lire sur l'aire des apports qu'elle
  // surplombe, sinon la courbe disparaît dans son propre fond.
  it("--violet tient 3:1 sur l'aire --violet-tint (ligne de valeur du graphe)", () => {
    expect(ratio(T["violet"], over(T["violet-tint"], T["bg-card"]))).toBeGreaterThanOrEqual(3);
  });
});

// En clair, sur une carte, le secondaire (7.08:1) et le tertiaire (5.69:1) se
// lisaient comme un seul gris : le secondaire descend vers 9:1.
describe("charte — rampe de texte du thème clair", () => {
  it("le secondaire tient 9:1 sur la carte, nettement au-dessus du tertiaire", () => {
    const sec = ratio(HALO["text-secondary"], HALO["bg-card"]);
    const ter = ratio(HALO["text-tertiary"], HALO["bg-card"]);
    expect(sec).toBeGreaterThanOrEqual(9);
    expect(sec / ter).toBeGreaterThanOrEqual(1.5);
  });
});

describe("charte — cohérence entre les deux thèmes", () => {
  it("les deux thèmes déclarent exactement les mêmes tokens", () => {
    expect(Object.keys(GEEK).sort()).toEqual(Object.keys(HALO).sort());
  });

  // Les polices appartiennent au STYLE (Classique, Épuré, Journal), pas au
  // thème : clair et sombre n'en déclarent aucune, sinon un thème posé plus bas
  // que <html> écraserait le style choisi.
  it("les thèmes ne déclarent aucune police ; trois familles en tout, une par style au plus deux", () => {
    expect(GEEK["font-family"]).toBeUndefined();
    expect(HALO["font-family"]).toBeUndefined();
    expect(GEEK["font-num"]).toBeUndefined();
    expect(HALO["font-num"]).toBeUndefined();
    const families = [...new Set([...css.matchAll(/@font-face\s*\{[^}]*font-family:\s*'([^']+)'/g)].map((m) => m[1]))];
    expect(families.sort()).toEqual(["Instrument Sans", "Instrument Serif", "Martian Mono"]);
  });

  // La police déclarée doit être une police CHARGÉE : pendant deux mois le thème
  // nommait une famille qu'aucune @font-face ne fournissait, et tout le texte
  // retombait sur Helvetica sans qu'aucun test ne bronche.
  it("chaque police nommée par un style a son @font-face auto-hébergée, fichiers présents", () => {
    const named = [...css.matchAll(/--font-(?:family|num):\s*'([^']+)'/g)].map((m) => m[1]);
    expect(new Set(named)).toEqual(new Set(["Instrument Sans", "Martian Mono", "Instrument Serif"]));
    for (const family of named) {
      expect(css).toMatch(new RegExp(`@font-face\\s*\\{[^}]*font-family:\\s*'${family}'`));
    }
    const urls = [...css.matchAll(/url\('(\/fonts\/[^']+)'\)/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThanOrEqual(6);
    for (const u of urls) expect(existsSync(resolve(__dirname, "../../public", `.${u}`))).toBe(true);
  });

  it("aucune police n'est chargée depuis un service tiers", () => {
    const declarations = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(declarations).not.toMatch(/@import/);
    expect(declarations).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
  });
});
