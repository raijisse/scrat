import { describe, it, expect } from "vitest";
import type { DashboardData } from "../../../types";
import camilleJson from "../../../utils/__tests__/fixtures/camille.all.json";
import samJson from "../../../utils/__tests__/fixtures/sam.all.json";
import { mergeProfiles } from "../../../utils/mergeProfiles";
import { buildPatrimoine, groupOf, type AccountLine, type PropertyLine } from "../patrimoineModel";

// Foyer FICTIF de démo (Camille & Sam), mêmes chiffres que la maquette 4-patrimoine.
const camille = camilleJson as unknown as DashboardData;
const sam = samJson as unknown as DashboardData;
const foyer = (() => {
  const r = mergeProfiles([{ profileId: "camille", data: camille }, { profileId: "sam", data: sam }]);
  if (!r.ok) throw new Error("fusion impossible");
  return r.data;
})();
const prefixOwner = (id: string) => id.slice(0, id.indexOf(":"));
const opts = (qui = "tous") => ({ ownerOf: prefixOwner, qui, from: "2026-01-01", to: "2026-11-11" });

describe("groupOf", () => {
  it("range chaque enveloppe dans son groupe", () => {
    expect(groupOf({ envelope_type: "pea" })).toBe("bourse");
    expect(groupOf({ envelope_type: "pee" })).toBe("retraite");
    expect(groupOf({ envelope_type: "assurance_vie" })).toBe("av");
    expect(groupOf({ envelope_type: "other", asset_class: "crypto" })).toBe("crypto");
    expect(groupOf({ envelope_type: "livret_a" })).toBe("livrets");
  });
});

describe("buildPatrimoine — foyer", () => {
  const v = buildPatrimoine(foyer, opts());

  it("total = patrimoine net du foyer, 10 comptes et 1 bien commun", () => {
    expect(v.total).toBeCloseTo(foyer.net_worth.total, 2);
    expect(Math.round(v.total)).toBe(251141);
    expect(v.accountCount).toBe(10);
    expect(v.propertyCount).toBe(1);
  });

  it("groupes par montant décroissant, parts qui somment à 100 %", () => {
    expect(v.groups.map((g) => g.key)).toEqual(["immo", "livrets", "bourse", "av", "retraite", "crypto"]);
    expect(v.groups.reduce((t, g) => t + g.share, 0)).toBeCloseTo(100, 6);
    expect(Math.round(v.groups[1].total)).toBe(54237);
  });

  it("bien commun : une ligne, deux titulaires à 50 %, part nette entière", () => {
    const p = v.groups[0].lines[0] as PropertyLine;
    expect(p.holders.map((h) => [h.profileId, h.share])).toEqual([["camille", 0.5], ["sam", 0.5]]);
    expect(p.balance).toBeCloseTo(122990, 0);
    expect(p.reval?.gain).toBeCloseTo(10500, 0);
  });

  it("plafonds, rendement et relevé portés par la ligne", () => {
    const lines = v.groups.flatMap((g) => g.lines).filter((l): l is AccountLine => l.kind === "account");
    const lep = lines.find((l) => l.id === "sam:lep")!;
    expect(lep.ceiling).toMatchObject({ full: true, ceiling: 10000 });
    const pea = lines.find((l) => l.id === "camille:pea")!;
    expect(pea.perf.kind).toBe("stat");
    expect(pea.ceiling).toMatchObject({ basis: "deposits", used: 17751 });
    expect(pea.reading).toBe("2026-10-03");
    // Le taux en vigueur au jour affiché (o.to), pas « taux réglementé ».
    expect(lines.find((l) => l.id === "camille:livret-a")!.perf).toMatchObject({ kind: "rate", rate: 0.017 });
  });

  it("impôt latent = celui du serveur (net de sortie 247 342 €, AV, PER et PEE compris)", () => {
    expect(v.exitTax).toBeCloseTo(foyer.net_worth.latent_exit_tax, 1);
    expect(Math.round(v.total - v.exitTax!)).toBe(247342);
  });

  it("vue par classe : même total, réparti espèces / lignes", () => {
    const sum = v.classes.reduce((t, g) => t + g.total, 0);
    expect(sum).toBeCloseTo(v.total, 2);
    expect(v.classes.find((g) => g.key === "real_estate")!.total).toBeCloseTo(122990, 0);
    expect(v.classes.find((g) => g.key === "stocks")!.lines.some((l) => l.targetId === "camille:pea")).toBe(true);
  });
});

describe("buildPatrimoine — filtre titulaire (?qui=)", () => {
  it("Camille seule : son patrimoine net, sa moitié du bien", () => {
    const v = buildPatrimoine(foyer, opts("camille"));
    expect(v.total).toBeCloseTo(camille.net_worth.total, 2);
    expect(v.accountCount).toBe(5);
    expect((v.groups.find((g) => g.key === "immo")!.lines[0] as PropertyLine).balance).toBeCloseTo(61495, 0);
  });
});

describe("buildPatrimoine — bien relevé après le début de la période", () => {
  it("la courbe le compte dès son premier jour : pas « ajouté », variation = la sienne", () => {
    const late = { ...camille, property_updates: camille.property_updates.filter((u) => u.date >= "2026-04-01") };
    const v = buildPatrimoine(late, { ownerOf: () => "camille", qui: "tous", from: "2026-01-01", to: "2026-11-11" });
    const p = v.groups.flatMap((g) => g.lines).find((l): l is PropertyLine => l.kind === "property")!;
    expect(p.variation!.added).toBe(false);
    // Premier relevé (01/04) tenu jusqu'au 01/01, puis −2 070 € de CRD par trimestre jusqu'au relevé du 01/10.
    expect(p.variation!.delta).toBeCloseTo(0.5 * (322_500 - 199_510 - (319_500 - 203_650)), 6);
  });
  it("courbe qui commence après le début de la période (foyer dont un membre a commencé plus tard) : la variation du bien, pas « ajouté »", () => {
    const late = { ...camille, history: camille.history.filter((h) => h.date >= "2026-03-02") };
    const v = buildPatrimoine(late, { ownerOf: () => "camille", qui: "tous", from: "2026-01-01", to: "2026-11-11" });
    const p = v.groups.flatMap((g) => g.lines).find((l): l is PropertyLine => l.kind === "property")!;
    expect(p.variation!.added).toBe(false);
    // Relevé du 01/01/2026 → relevé du 01/10/2026, tenu jusqu'au 11/11.
    expect(p.variation!.delta).toBeCloseTo(0.5 * (322_500 - 199_510 - (318_000 - 205_720)), 6);
  });
});
