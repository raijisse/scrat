import { describe, it, expect } from "vitest";
import type { DashboardData } from "../../types";
import camilleJson from "./fixtures/camille.all.json";
import samJson from "./fixtures/sam.all.json";
import { mergeProfiles } from "../mergeProfiles";
import { decompose, splitParts } from "../growth";
import { savingsEffort } from "../effort";

// Foyer FICTIF de démo (Camille & Sam), comme growth.test.ts.
const camille = camilleJson as unknown as DashboardData;
const sam = samJson as unknown as DashboardData;
const TODAY = "2026-11-11";
const foyer = (() => {
  const r = mergeProfiles([{ profileId: "camille", data: camille }, { profileId: "sam", data: sam }]);
  if (!r.ok) throw new Error("fusion impossible");
  return r.data;
})();
const members = [{ id: "camille", name: "Camille" }, { id: "sam", name: "Sam" }];
const incomes: Record<string, number> = { camille: 46_000, sam: 38_500 };

describe("savingsEffort — l'effort d'épargne de chacun", () => {
  const b = decompose(foyer, "2026-01-01", TODAY);
  const rows = savingsEffort(b, members, (id) => incomes[id] ?? null);

  it("versé et prêt remboursé par personne, à l'euro, sommant aux totaux du héros", () => {
    expect(rows.map((r) => [r.id, r.verse, r.pret, r.effort])).toEqual([
      ["camille", 6654, 3105, 9759],
      ["sam", 7890, 3105, 10995],
    ]);
    const p = splitParts(b);
    expect(rows.reduce((t, r) => t + r.verse, 0)).toBe(p.epargne);
    expect(rows.reduce((t, r) => t + r.pret, 0)).toBe(p.pret);
  });

  it("le prêt d'un bien commun se répartit selon les parts de chacun", () => {
    const shares = foyer.properties.map((p) => [p.id.split(":")[0], p.share]);
    expect(shares).toEqual([["camille", 0.5], ["sam", 0.5]]);
    expect(rows[0].pret).toBe(rows[1].pret);
  });

  it("rapporté aux revenus déclarés quand ils sont connus", () => {
    expect(rows[0].income).toBe(46_000);
    expect(rows[0].pct).toBeCloseTo((9759 / 46_000) * 100, 6);
    const unknown = savingsEffort(b, members, (id) => (id === "sam" ? 0 : null));
    expect(unknown.map((r) => r.pct)).toEqual([null, null]);
  });

  it("vue profil : ids sans préfixe, le seul membre porte tout", () => {
    const one = savingsEffort(decompose(camille, "2026-01-01", TODAY), [members[0]], () => null);
    expect(one.map((r) => [r.verse, r.pret])).toEqual([[6654, 3105]]);
  });
});
