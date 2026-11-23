import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

/**
 * Une var() qui ne pointe sur rien ne casse rien de visible au build : le
 * navigateur prend la valeur de repli, ou rien. C'est ainsi que la bannière
 * hors-ligne s'affichait en barre noire sur le thème clair (--bg n'existait pas,
 * le repli #0a0a0f venait de l'ancienne charte) et que des surfaces devenaient
 * transparentes. Ce test exige que chaque variable utilisée soit définie.
 */

const SRC = resolve(__dirname, "..");

function walk(dir: string, ext: RegExp, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "__harness__" || name === "node_modules") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, ext, out);
    else if (ext.test(name)) out.push(p);
  }
  return out;
}

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const cssFiles = walk(SRC, /\.css$/);
const codeFiles = walk(SRC, /\.tsx?$/).filter((f) => !/\.test\.tsx?$/.test(f));

// Définies : toute déclaration `--x:` d'un CSS, plus les propriétés posées en
// inline depuis le code (style={{ "--bar-color": c }}, setProperty("--x", …)).
const defined = new Set<string>();
for (const f of cssFiles) {
  for (const m of stripComments(readFileSync(f, "utf8")).matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]);
}
for (const f of codeFiles) {
  for (const m of readFileSync(f, "utf8").matchAll(/["'`](--[\w-]+)["'`]\s*[:,)]/g)) defined.add(m[1]);
}

function usages(files: string[], strip: (s: string) => string) {
  const out: { name: string; where: string }[] = [];
  for (const f of files) {
    const src = strip(readFileSync(f, "utf8"));
    for (const m of src.matchAll(/var\(\s*(--[\w-]*[\w])(?![\w-]|\$)/g)) {
      const line = src.slice(0, m.index).split("\n").length;
      out.push({ name: m[1], where: `${relative(SRC, f)}:${line}` });
    }
  }
  return out;
}

describe("tokens — aucune var() orpheline", () => {
  it("chaque var() des fichiers CSS désigne une variable définie", () => {
    const missing = usages(cssFiles, stripComments).filter((u) => !defined.has(u.name));
    expect(missing.map((u) => `${u.name} (${u.where})`)).toEqual([]);
  });

  it("chaque var() écrite dans le code (fill, style) désigne une variable définie", () => {
    const missing = usages(codeFiles, (s) => s).filter((u) => !defined.has(u.name));
    expect(missing.map((u) => `${u.name} (${u.where})`)).toEqual([]);
  });

  // La rampe de texte est testée à 4.5:1 (tokens.contrast.test.ts) ; une
  // opacité posée sur du texte la contourne en silence. Le « € » à opacity 0.55
  // tombait à 2,3:1, des dates à 0.7 sous 3,7:1. Pour pâlir un texte : un cran
  // plus bas dans la rampe (--text-secondary, --text-tertiary).
  it("aucune règle ne pâlit un TEXTE par l'opacité", () => {
    const NON_TEXT = new Set([".account-row-spark"]); // tracé SVG : `color` y sert de stroke
    const offenders: string[] = [];
    for (const f of cssFiles) {
      const src = stripComments(readFileSync(f, "utf8"));
      for (const m of src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = m[1].trim().split("\n").pop()!.trim();
        const body = m[2];
        const op = /(?<![-\w])opacity:\s*(0?\.\d+)/.exec(body);
        if (op && /(?<![-\w])color:/.test(body) && Number(op[1]) > 0 && !NON_TEXT.has(selector)) {
          offenders.push(`${relative(SRC, f)} ${selector} (opacity ${op[1]})`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  // Un thème = un bloc de tokens dans styles.css. 37 règles [data-theme] étaient
  // éparpillées dans les composants (« fond élevé en sombre » ×9, « filet en
  // sombre » ×7…) : un troisième thème aurait dû les retrouver une à une. Le
  // composant lit un rôle (--surface-edge, --surface-control, --hover-row…).
  it("aucun composant ne redéclare le thème : [data-theme] vit dans styles.css", () => {
    const ALLOWED: Record<string, string> = {
      // Champs : unifiés par ailleurs (.fld-input / .pat-input / .form-input) ;
      // --surface-control est le fond prévu pour eux.
      "components/settings/field.css": "champ en cours d'unification",
      // « Faire le point » violet plein : repris avec la règle « un violet
      // plein par écran ».
      "components/Sidebar.css": "bouton Faire le point",
    };
    const offenders = cssFiles
      .map((f) => relative(SRC, f))
      .filter((f) => f !== "styles.css" && !(f in ALLOWED))
      .filter((f) => /\[data-theme/.test(stripComments(readFileSync(join(SRC, f), "utf8"))));
    expect(offenders).toEqual([]);
  });

  // L'audit de la v0.3.0 a trouvé 35 tokens jamais lus sur 157, dont une couche
  // de rôles entière et un --gold violet en clair, doré en sombre. Un token de
  // thème ou de rôle sans lecteur est supprimé, pas gardé « au cas où ».
  it("chaque token des thèmes et de la couche de rôles est lu quelque part", () => {
    const styles = stripComments(readFileSync(join(SRC, "styles.css"), "utf8"));
    const block = (selector: string) => {
      const start = styles.indexOf(selector);
      expect(start, selector).toBeGreaterThanOrEqual(0);
      const open = styles.indexOf("{", start);
      return styles.slice(open + 1, styles.indexOf("}", open));
    };
    const declared = new Set<string>();
    for (const sel of [':root,\n[data-theme="halo"]', '[data-theme="geek"]', ":root,\n[data-theme] {"]) {
      for (const m of block(sel).matchAll(/(--[\w-]+)\s*:/g)) declared.add(m[1]);
    }
    const read = new Set(usages([...cssFiles, ...codeFiles], stripComments).map((u) => u.name));
    // Familles lues par gabarit : `var(--seq-${i})`.
    const families = [...codeFiles.flatMap((f) => [...readFileSync(f, "utf8").matchAll(/var\((--[\w-]+-)\$\{/g)].map((m) => m[1]))];
    const unread = [...declared].filter((t) => !read.has(t) && !families.some((p) => new RegExp(`^${p}\\d+$`).test(t)));
    expect(declared.size).toBeGreaterThan(60);
    expect(unread).toEqual([]);
  });

  // 13 z-index étaient restés en dur (9 à 2000) malgré l'échelle --z-* : la
  // bottom-sheet (300) passait au-dessus des toasts (200). Toute couche globale
  // est une couche nommée ; 0 à 2 ordonnent l'intérieur d'un composant.
  it("chaque z-index est une couche --z-* (ou 0 à 2, local à un composant)", () => {
    const ALLOWED = new Set(["components/EntryFormModal.css"]); // modale supprimée par ailleurs
    const offenders: string[] = [];
    for (const f of cssFiles) {
      const rel = relative(SRC, f);
      if (ALLOWED.has(rel)) continue;
      for (const m of stripComments(readFileSync(f, "utf8")).matchAll(/z-index:\s*([^;]+);/g)) {
        const v = m[1].trim();
        if (!/^var\(--z-[a-z]+\)$/.test(v) && !/^[0-2]$/.test(v)) offenders.push(`${rel}: ${v}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("les toasts passent au-dessus des feuilles et de la palette", () => {
    const z = (name: string) => Number(new RegExp(`--z-${name}:\\s*(\\d+)`).exec(readFileSync(join(SRC, "styles.css"), "utf8"))![1]);
    expect(z("toast")).toBeGreaterThan(z("modal"));
    expect(z("toast")).toBeGreaterThan(z("popover"));
    expect(z("modal")).toBeGreaterThan(z("scrim"));
    expect(z("screen")).toBeGreaterThan(z("nav"));
  });

  it("le test voit bien les fichiers (garde contre un chemin cassé)", () => {
    expect(cssFiles.length).toBeGreaterThan(30);
    expect(defined.has("--bg-primary")).toBe(true);
    expect(defined.has("--bar-color")).toBe(true); // posée en inline par ProgressBar
  });
});
