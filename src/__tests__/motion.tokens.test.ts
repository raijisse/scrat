import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { FAST_MS, UI_MS, ROUTE_MS, STAGGER_MS, EASE } from "../motion";

/**
 * Le système de motion est déclaré deux fois : en CSS pour les transitions
 * déclaratives, en TS pour framer-motion. Deux sources, donc une dérive
 * possible — et une dérive ici ne casse rien, elle rend juste l'app
 * incohérente en silence, ce qui est pire. Ce test lit le CSS et exige que
 * les deux disent la même chose.
 */
const css = readFileSync(resolve(__dirname, "../styles.css"), "utf8");

function tokenValue(name: string): string {
  // Première déclaration seulement : le bloc @media prefers-reduced-motion
  // redéclare les mêmes tokens à 0.01ms, et ce n'est pas celle qu'on compare.
  const m = new RegExp(`--${name}:\\s*([^;]+);`).exec(css);
  if (!m) throw new Error(`token --${name} introuvable dans styles.css`);
  return m[1].trim();
}

describe("tokens de motion — CSS et TS ne doivent pas diverger", () => {
  it.each([
    ["d-fast", FAST_MS],
    ["d-ui", UI_MS],
    ["d-route", ROUTE_MS],
    ["stagger", STAGGER_MS],
  ])("--%s vaut %ims des deux côtés", (token, ms) => {
    expect(tokenValue(token)).toBe(`${ms}ms`);
  });

  it("--ease est la même courbe des deux côtés", () => {
    expect(tokenValue("ease")).toBe(`cubic-bezier(${EASE.join(", ")})`);
  });

  it("le garde prefers-reduced-motion existe et est global", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    // Un garde qui ne couvrirait qu'un composant est le bug qu'on vient de
    // corriger : on exige le sélecteur universel.
    expect(css).toMatch(/\*,\s*\n\s*\*::before,\s*\n\s*\*::after\s*\{/);
  });

  it("aucun `transition: all` ne revient par la petite porte", () => {
    // styles.css est le seul fichier autorisé à en parler — dans un commentaire.
    const declarations = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(declarations).not.toMatch(/transition:\s*all/);
  });
});
