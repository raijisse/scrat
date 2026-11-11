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

  it("le test voit bien les fichiers (garde contre un chemin cassé)", () => {
    expect(cssFiles.length).toBeGreaterThan(30);
    expect(defined.has("--bg-primary")).toBe(true);
    expect(defined.has("--bar-color")).toBe(true); // posée en inline par ProgressBar
  });
});
