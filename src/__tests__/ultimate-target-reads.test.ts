// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * L'objectif long terme ne pilote plus rien à l'écran (spec §5.6) : le projet
 * épinglé de chacun le remplace sur l'Accueil, dans Faire le point et à la
 * création du profil. Le champ reste en base (retour arrière) ; ces écrans ne
 * doivent plus le lire ni l'écrire.
 */

const SRC = resolve(__dirname, "..");
const SCREENS = ["components/home/GoalsCard.tsx", "components/point/PointFlow.tsx", "components/OnboardingWizard.tsx"];

describe("objectif long terme : plus lu par l'Accueil, le point ni la création de profil", () => {
  it.each(SCREENS)("%s ne mentionne ni ultimate_target ni ultimateTarget", (file) => {
    const source = readFileSync(join(SRC, file), "utf8");
    expect(source.length).toBeGreaterThan(0);
    const hits = source
      .split("\n")
      .flatMap((line, i) => (/ultimate_?target/i.test(line) ? [`${file}:${i + 1}: ${line.trim()}`] : []));
    expect(hits, "Lire le projet épinglé (data[pid].pinned_project), plus l'objectif long terme").toEqual([]);
  });
});
