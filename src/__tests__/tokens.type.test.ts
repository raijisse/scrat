import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

/**
 * L'échelle typographique ne tient que si rien ne la contourne. Avant elle :
 * 8 tailles en jetons, 75 tailles en dur, 4 graisses — 35 à 40 styles de texte
 * par écran, lus comme « trop de polices ». Ce test exige que toute taille et
 * toute graisse passe par les jetons, et que chaque style définisse ses polices.
 */

const SRC = resolve(__dirname, "..");
const SCALE = ["s", "m", "l", "xl", "xxl"];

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
const stripFontFaces = (s: string) => s.replace(/@font-face\s*\{[^}]*\}/g, "");
const cssFiles = walk(SRC, /\.css$/);
const codeFiles = walk(SRC, /\.tsx?$/).filter((f) => !/\.test\.tsx?$/.test(f));
const stylesCss = readFileSync(join(SRC, "styles.css"), "utf8");

/** Déclarations `prop: valeur` d'un CSS, avec le fichier pour le message. */
function declarations(prop: string): { file: string; value: string }[] {
  const out: { file: string; value: string }[] = [];
  const re = new RegExp(`(?<![-\\w])${prop}\\s*:\\s*([^;}]+)`, "g");
  for (const f of cssFiles) {
    const css = stripFontFaces(stripComments(readFileSync(f, "utf8")));
    for (const m of css.matchAll(re)) out.push({ file: relative(SRC, f), value: m[1].trim() });
  }
  return out;
}

/** Les affiches du Bilan de l'année sont dimensionnées sur leur conteneur
 *  (clamp + cqi) : un format d'affiche partageable, hors de l'interface. */
const isBilanPoster = (d: { file: string; value: string }) =>
  d.file.endsWith("Bilan.css") && /^clamp\(/.test(d.value);

describe("échelle typographique — aucune taille ni graisse hors jetons", () => {
  it("toute font-size est un jeton de l'échelle (ou hérite)", () => {
    const ok = new RegExp(`^(inherit|var\\(--fs-(${SCALE.join("|")}|input-touch)\\))( !important)?$`);
    const bad = declarations("font-size")
      .filter((d) => !ok.test(d.value) && !isBilanPoster(d))
      .map((d) => `${d.file}: ${d.value}`);
    expect(bad).toEqual([]);
  });

  it("deux graisses seulement, toujours par leur jeton", () => {
    const bad = declarations("font-weight")
      .filter((d) => !/^(inherit|var\(--fw-(regular|strong)\)|var\(--micro-fw\))( !important)?$/.test(d.value))
      .map((d) => `${d.file}: ${d.value}`);
    expect(bad).toEqual([]);
  });

  it("styles.css définit les cinq tailles et rien d'autre", () => {
    const defined = [...stylesCss.matchAll(/--fs-([\w-]+)\s*:/g)].map((m) => m[1]);
    expect([...new Set(defined)].sort()).toEqual([...SCALE, "input-touch"].sort());
  });

  it("aucune taille ni graisse numérique en ligne dans le code", () => {
    const bad: string[] = [];
    for (const f of codeFiles) {
      const code = readFileSync(f, "utf8");
      for (const m of code.matchAll(/\b(fontSize|fontWeight)\s*:\s*(\d[\d.]*)/g)) {
        bad.push(`${relative(SRC, f)}: ${m[0]}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("styles — chacun définit ses polices", () => {
  const block = (selector: string) => {
    const css = stripComments(stylesCss);
    const i = css.indexOf(`${selector} {`);
    if (i < 0) throw new Error(`bloc ${selector} introuvable dans styles.css`);
    return css.slice(i, css.indexOf("}", i));
  };

  it("Classique : Instrument Sans pour le texte, Martian Mono pour les chiffres", () => {
    const classique = stripComments(stylesCss).match(/:root \{\s*--font-family[^}]*\}/)?.[0] ?? "";
    expect(classique).toMatch(/--font-family:\s*'Instrument Sans'/);
    expect(classique).toMatch(/--font-num:\s*'Martian Mono'/);
  });

  it("Épuré : les chiffres dans la police du texte", () => {
    expect(block(':root[data-style="epure"]')).toMatch(/--font-num:\s*var\(--font-family\)/);
  });

  it("Journal : tout en Instrument Serif, sans faux gras, cinq tailles redéfinies", () => {
    const journal = block(':root[data-style="journal"]');
    expect(journal).toMatch(/--font-family:\s*'Instrument Serif'/);
    expect(journal).toMatch(/--font-num:\s*var\(--font-family\)/);
    expect(journal).toMatch(/font-synthesis:\s*none/);
    for (const t of SCALE) expect(journal).toMatch(new RegExp(`--fs-${t}:`));
  });

  it("les trois familles sont auto-hébergées", () => {
    for (const family of ["Instrument Sans", "Martian Mono", "Instrument Serif"]) {
      expect(stylesCss).toMatch(new RegExp(`font-family: '${family}';\\s*[^}]*src: url\\('/fonts/`));
    }
  });
});
