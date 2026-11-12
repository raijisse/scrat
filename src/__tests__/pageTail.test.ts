// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

/**
 * La page s'arrête juste après son contenu (12/11/2026 : ~200 px de vide sous
 * la carte Revenus, sur Mac comme sur téléphone, et la colonne de la sidebar
 * coupée avant le bas). jsdom ne calcule pas de layout : on garde la SOURCE.
 */

const SRC = resolve(__dirname, "..");
const read = (p: string) => readFileSync(join(SRC, p), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "__tests__" || name === "__harness__" || name === "node_modules") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith(".tsx") && !/\.test\.tsx$/.test(name)) out.push(p);
  }
  return out;
}

describe("bas de page", () => {
  it("aucune <table> n'est masquée par .sr-only elle-même", () => {
    // Une table ignore height et overflow : en .sr-only (absolue, 1 px) elle
    // garde toute sa hauteur et allonge le document sous le contenu.
    const offenders = walk(SRC).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/<table\b[^>]*\bsr-only\b/g)].map(() => relative(SRC, file)),
    );
    expect(offenders, "envelopper la table dans un <div className=\"sr-only\">").toEqual([]);
  });

  it("téléphone : la réserve sous le contenu suit la barre d'onglets, safe-area comprise", () => {
    const tabbar = read("components/shell/TabBar.css");
    const shell = read("components/AppShell.css");
    const SAFE = "max(12px, env(safe-area-inset-bottom))";
    expect(tabbar.match(/\.tabbar\s*\{[^}]*\}/)?.[0]).toContain(SAFE);
    const phone = shell.match(/\.shell-phone \.appshell-content\s*\{[^}]*\}/)?.[0] ?? "";
    expect(phone).toContain(`calc(84px + ${SAFE})`);
  });
});
