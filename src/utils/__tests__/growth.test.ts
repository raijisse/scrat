import { describe, it, expect } from "vitest";
import type { DashboardData } from "../../types";
import camilleJson from "./fixtures/camille.all.json";
import samJson from "./fixtures/sam.all.json";
import { mergeProfiles } from "../mergeProfiles";
import {
  accountApportsSeries,
  apportsSeries,
  breakdownRows,
  decompose,
  narrative,
  periodLead,
  periodStart,
  PERF_KEY,
  roundParts,
  splitParts,
  valueAt,
  valuationKind,
  type GrowthPeriod,
} from "../growth";
import { richToText } from "../richText";
import { propertyAt } from "../propertyEquity";

// Foyer FICTIF de démo (Camille & Sam) — mêmes fixtures que la maquette, dont
// model.py est la spécification exécutable des chiffres attendus ici.
const camille = camilleJson as unknown as DashboardData;
const sam = samJson as unknown as DashboardData;
const TODAY = "2026-11-11";
const foyer = (() => {
  const r = mergeProfiles([{ profileId: "camille", data: camille }, { profileId: "sam", data: sam }]);
  if (!r.ok) throw new Error("fusion impossible");
  return r.data;
})();

const money = (v: number, o: { signed?: boolean } = {}) =>
  `${o.signed && Math.round(v) > 0 ? "+" : ""}${Math.round(v).toLocaleString("fr-FR").replace(/\s/g, " ")} €`;

describe("valueAt / propertyAt", () => {
  const s = [{ date: "2026-01-03", total: 100 }, { date: "2026-02-03", total: 150 }];
  it("tient la dernière valeur connue, 0 avant le premier point", () => {
    expect(valueAt(s, "2026-01-02")).toBe(0);
    expect(valueAt(s, "2026-01-03")).toBe(100);
    expect(valueAt(s, "2026-01-20")).toBe(100);
    expect(valueAt(s, "2030-01-01")).toBe(150);
  });
  it("interpole la valeur d'un bien entre deux relevés, tient le CRD jusqu'au suivant", () => {
    const ups = [
      { id: "a", property_id: "p", date: "2026-01-01", estimated_value: 100, crd: 50 },
      { id: "b", property_id: "p", date: "2026-01-11", estimated_value: 200, crd: 40 },
    ];
    const data = { properties: [{ id: "p", label: "Maison", purchase_price: 90, share: 1 }], property_updates: ups };
    expect(propertyAt(data, "p", "2025-12-31")).toBeNull();
    expect(propertyAt(data, "p", "2026-01-06")).toEqual({ value: 150, crd: 50 });
    expect(propertyAt(data, "p", "2026-01-11")).toEqual({ value: 200, crd: 40 });
    expect(propertyAt(data, "p", "2026-02-01")).toEqual({ value: 200, crd: 40 });
  });
});

describe("valuationKind — le périmètre de period_perf", () => {
  it.each([
    [{ envelope_type: "pea" as const }, "placements"],
    [{ envelope_type: "pee" as const }, "placements"],
    [{ envelope_type: "per" as const, asset_class: "crypto" as const }, "placements"],
    [{ envelope_type: "other" as const, asset_class: "crypto" as const }, "crypto"],
    [{ envelope_type: "lep" as const }, "livrets"],
    [{ envelope_type: "other" as const }, "autres"],
  ])("%o → %s", (acc, kind) => expect(valuationKind(acc)).toBe(kind));
});

describe("decompose — chiffres de model.py", () => {
  it("Camille, 2026 : chaque part au montant de la maquette, résidu nul", () => {
    const b = decompose(camille, "2026-01-01", TODAY);
    expect(Math.round(b.delta)).toBe(23770);
    expect(Math.round(b.versements)).toBe(6654);
    expect(Math.round(b.ajoutes)).toBe(6554);
    expect(Math.round(b.capitalRembourse)).toBe(3105);
    expect(Math.round(b.reval)).toBe(2250);
    expect(Math.abs(b.residu)).toBeLessThan(1e-6);
    expect(b.addedAccountIds).toEqual(["ldds"]);
  });

  it("Sam, octobre : 567 € versés, −17 € d'effet marché", () => {
    const b = decompose(sam, "2026-10-01", "2026-11-01");
    expect(Math.round(b.delta)).toBe(550);
    expect(Math.round(b.versements)).toBe(567);
    expect(Math.round(b.valorisation)).toBe(-17);
  });

  // La part « marchés des placements » est, au centime, le gain € du backend
  // sur la même fenêtre : même périmètre (is_investment), mêmes flux.
  const periods: GrowthPeriod[] = ["1M", "3M", "YTD", "1A", "Tout"];
  it.each(periods.flatMap((p) => [["camille", p], ["sam", p]] as const))(
    "%s, %s : marchés = period_perf.gain_eur au centime",
    (who, period) => {
      const data = who === "camille" ? camille : sam;
      const from = periodStart(period, TODAY, data.history[0].date);
      const b = decompose(data, from, TODAY);
      expect(b.marches).toBeCloseTo(data.period_perf[PERF_KEY[period]]!.gain_eur, 2);
      expect(Math.abs(b.residu)).toBeLessThan(1e-6);
    },
  );

  it("foyer fusionné, 2026 : le détail du héros de la maquette", () => {
    const b = decompose(foyer, "2026-01-01", TODAY);
    expect(b.start).toBeCloseTo(202214.41, 1);
    expect(b.end).toBeCloseTo(251140.77, 1);
    expect(b.delta).toBeCloseTo(48926.36, 1);
    expect(b.versements).toBeCloseTo(14544, 2);
    expect(b.ajoutes).toBeCloseTo(16853.6, 2);
    expect(b.capitalRembourse).toBeCloseTo(6210, 2);
    expect(b.reval).toBeCloseTo(4500, 2);
    expect(b.marches).toBeCloseTo(6278.15, 2);
    expect(b.crypto).toBeCloseTo(-242.99, 2);
    expect(b.interetsLivrets).toBeCloseTo(783.6, 2);
    expect(Math.abs(b.residu)).toBeLessThan(1e-6);
    expect(b.addedAccountIds.sort()).toEqual(["camille:ldds", "sam:lep"]);
    // Barre du héros : 14 544 + 6 210 + 16 853 + 11 319 = 48 926, à l'euro.
    expect(splitParts(b)).toEqual({ epargne: 14544, pret: 6210, ajoutes: 16853, valorisation: 11319, delta: 48926 });
  });

  it("« Épargne versée » = versements nets sur les comptes, sans le capital remboursé du prêt", () => {
    const b = decompose(foyer, "2026-01-01", TODAY);
    expect(b.epargne).toBeCloseTo(b.versements, 6);
    expect(b.epargne).toBeCloseTo(14544, 2);
    expect(b.capitalRembourse).toBeCloseTo(6210, 2);
    // Le remboursé de chaque copie de bien (une par propriétaire, à sa quote-part).
    expect(b.perProperty.reduce((t, p) => t + p.rembourse, 0)).toBeCloseTo(b.capitalRembourse, 6);
    expect(b.perProperty.map((p) => p.propertyId.split(":")[0]).sort()).toEqual(["camille", "sam"]);
  });

  it("un bien qui entre dans le suivi pendant la période est un ajout", () => {
    const b = decompose(camille, "2024-12-01", "2025-06-01");
    const prop = camille.properties[0];
    const first = camille.property_updates.slice().sort((x, y) => x.date.localeCompare(y.date))[0];
    expect(b.addedPropertyIds).toEqual([prop.id]);
    expect(Math.abs(b.residu)).toBeLessThan(1e-6);
    expect(b.ajoutes).toBeGreaterThan(prop.share * (first.estimated_value - first.crd) - 1);
  });
});

describe("apportsSeries", () => {
  it("part de la valeur de départ, finit sur départ + épargne + ajouts", () => {
    const pts = apportsSeries(foyer, "2026-01-01", TODAY);
    const b = decompose(foyer, "2026-01-01", TODAY);
    expect(pts[0]).toEqual({ date: "2026-01-01", value: b.start, apports: b.start, epargne: 0, pret: 0, ajoutes: 0 });
    const last = pts[pts.length - 1];
    expect(last.date).toBe(TODAY);
    expect(last.value).toBeCloseTo(b.end, 6);
    expect(last.apports).toBeCloseTo(b.start + b.versements + b.ajoutes + b.capitalRembourse, 6);
    // valeur − apports = valorisation (+ résidu nul)
    expect(last.value - last.apports).toBeCloseTo(b.valorisation, 6);
  });

  it("est alignée sur les dates de l'historique", () => {
    const pts = apportsSeries(camille, "2026-10-01", TODAY);
    const hist = camille.history.filter((p) => p.date > "2026-10-01" && p.date <= TODAY).map((p) => p.date);
    expect(pts.map((p) => p.date)).toEqual(["2026-10-01", ...hist]);
  });

  // La courbe en couches de l'accueil : chaque part de la décomposition a sa
  // couche, cumulée depuis le début de la période, et elles somment aux apports.
  it("sépare les apports en trois couches : épargne versée, prêt remboursé, comptes ajoutés", () => {
    for (const [data, from] of [[foyer, "2026-01-01"], [sam, "2025-06-01"]] as const) {
      const pts = apportsSeries(data, from, TODAY);
      const start = pts[0].value;
      for (const p of [pts[1], pts[Math.floor(pts.length / 2)], pts[pts.length - 1]]) {
        const b = decompose(data, from, p.date);
        expect(p.epargne).toBeCloseTo(b.versements, 6);
        expect(p.pret).toBeCloseTo(b.capitalRembourse, 6);
        expect(p.ajoutes).toBeCloseTo(b.ajoutes, 6);
        expect(start + p.epargne + p.pret + p.ajoutes).toBeCloseTo(p.apports, 6);
      }
    }
  });

  it("chaque point égale la décomposition à cette date (pas de dérive)", () => {
    const pts = apportsSeries(sam, "2025-06-01", TODAY);
    for (const p of [pts[40], pts[200], pts[400]]) {
      const b = decompose(sam, "2025-06-01", p.date);
      expect(p.apports).toBeCloseTo(b.start + b.versements + b.ajoutes + b.capitalRembourse, 6);
    }
  });
});

describe("accountApportsSeries — « versé net » d'une fiche compte", () => {
  it("PEA de Camille : 17 674 € versés nets, sur les dates du compte", () => {
    const pts = accountApportsSeries(camille, "pea");
    expect(pts.length).toBe(camille.account_history.pea.length);
    expect(pts[pts.length - 1].apports).toBe(17674);
    expect(pts[pts.length - 1].value).toBe(camille.account_history.pea[camille.account_history.pea.length - 1].total);
  });

  it("se recale sur total_deposits quand il est déclaré", () => {
    const data = { ...camille, accounts: camille.accounts.map((a) => (a.id === "pea" ? { ...a, total_deposits: 20000 } : a)) };
    const pts = accountApportsSeries(data, "pea");
    expect(pts[pts.length - 1].apports).toBe(20000);
  });

  it("filtre sur la période demandée", () => {
    const pts = accountApportsSeries(camille, "pea", "2026-01-01", TODAY);
    expect(pts[0].date >= "2026-01-01").toBe(true);
    expect(accountApportsSeries(camille, "inconnu")).toEqual([]);
  });
});

describe("periodStart", () => {
  it("aligne les fenêtres sur le backend", () => {
    expect(periodStart("1M", TODAY)).toBe("2026-10-11");
    expect(periodStart("3M", TODAY)).toBe("2026-08-11");
    expect(periodStart("1A", TODAY)).toBe("2025-11-11");
    expect(periodStart("YTD", TODAY)).toBe("2026-01-01");
    expect(periodStart("Tout", TODAY, "2025-01-03")).toBe("2025-01-03");
    expect(periodStart("1M", "2026-03-31")).toBe("2026-02-28");
    expect(periodStart("3M", "2026-01-15")).toBe("2025-10-15");
  });
});

describe("roundParts", () => {
  it("les parts arrondies somment au total arrondi", () => {
    expect(roundParts([20754.4, 16853.6, 11318.36])).toEqual([20754, 16854, 11318]);
    const parts = roundParts([1.4, 1.4, 1.4], 4.2);
    expect(parts.reduce((t, v) => t + v, 0)).toBe(4);
  });
  it("tient avec des parts négatives", () => {
    const parts = roundParts([927.2, -17.4, 0.3]);
    expect(parts.reduce((t, v) => t + v, 0)).toBe(Math.round(927.2 - 17.4 + 0.3));
  });
});

describe("periodLead", () => {
  it.each([
    ["2026-10-01", "2026-11-01", "En octobre 2026"],
    ["2026-10-01", "2026-10-31", "En octobre 2026"],
    ["2026-10-03", TODAY, "Depuis le 3 octobre 2026"],
    ["2026-01-01", TODAY, "Depuis le 1er janvier 2026"],
    ["2025-11-11", TODAY, "Depuis le 11 novembre 2025"],
  ])("%s → %s : %s", (from, to, lead) => expect(periodLead(from, to)).toBe(lead));
});

describe("narrative — la phrase récit", () => {
  const text = (b: Parameters<typeof narrative>[0], lead = "En octobre") => richToText(narrative(b, lead), money);
  const z = { epargne: 0, capitalRembourse: 0, ajoutes: 0, valorisation: 0, residu: 0, delta: 0 };

  it("épargne et effet marché (Camille, octobre)", () => {
    const b = decompose(camille, "2026-10-01", "2026-11-01");
    expect(text(b, periodLead(b.from, b.to))).toBe(
      "En octobre 2026, ton patrimoine a pris +1 149 € : 927 € épargnés et 222 € d'effet marché.",
    );
  });

  it("marchés négatifs : la perte est nommée", () => {
    const b = decompose(sam, "2026-10-01", "2026-11-01");
    expect(text(b)).toBe("En octobre, ton patrimoine a pris +550 € : 567 € épargnés, mais les marchés t'ont coûté 17 €.");
  });

  it("comptes ajoutés au suivi : ni épargne ni gain, et dit comme tel", () => {
    const b = decompose(foyer, "2026-01-01", TODAY);
    expect(text(b, "Depuis le 1er janvier")).toBe(
      "Depuis le 1er janvier, ton patrimoine a pris +48 926 € : 14 544 € épargnés, 6 210 € de prêt remboursé, 16 853 € de comptes ajoutés au suivi et 11 319 € d'effet marché.",
    );
  });

  it("recul", () => {
    expect(text({ ...z, epargne: 400, valorisation: -630, delta: -230 })).toBe(
      "En octobre, ton patrimoine a reculé de 230 € : 400 € épargnés, mais les marchés t'ont coûté 630 €.",
    );
    expect(text({ ...z, valorisation: -230, delta: -230 })).toBe(
      "En octobre, ton patrimoine a reculé de 230 € : les marchés t'ont coûté 230 €.",
    );
  });

  it("une seule cause", () => {
    expect(text({ ...z, epargne: 927, delta: 927 })).toBe("En octobre, ton patrimoine a pris +927 €, entièrement épargnés.");
    expect(text({ ...z, valorisation: 161, delta: 161 })).toBe("En octobre, ton patrimoine a pris +161 €, entièrement d'effet marché.");
    expect(text({ ...z, capitalRembourse: 953, delta: 953 })).toBe("En octobre, ton patrimoine a pris +953 €, entièrement du prêt remboursé.");
  });

  it("le prêt remboursé est dit à part de l'épargne versée", () => {
    expect(text({ ...z, epargne: 600, capitalRembourse: 953, valorisation: 120, delta: 1673 })).toBe(
      "En octobre, ton patrimoine a pris +1 673 € : 600 € épargnés, 953 € de prêt remboursé et 120 € d'effet marché.",
    );
  });

  it("rien n'a bougé", () => {
    expect(text(z)).toBe("En octobre, ton patrimoine n'a pas bougé.");
  });

  it("stable mais pas immobile", () => {
    expect(text({ ...z, epargne: 300, valorisation: -300, delta: 0 })).toBe(
      "En octobre, ton patrimoine est resté stable : 300 € épargnés, mais les marchés t'ont coûté 300 €.",
    );
  });

  it("les montants restent des morceaux (mode confidentialité)", () => {
    const parts = narrative({ ...z, epargne: 927, valorisation: 161, delta: 1088 }, "En octobre");
    expect(parts.filter((p) => typeof p !== "string")).toHaveLength(3);
    expect(richToText(parts, () => "•••• €")).not.toMatch(/\d/);
  });
});

describe("breakdownRows — la cascade de la maquette", () => {
  it("foyer 2026 : chaque ligne à l'euro, mêmes totaux que la barre du héros", () => {
    const b = decompose(foyer, "2026-01-01", TODAY);
    const rows = breakdownRows(b);
    expect(rows.map((r) => [r.key, r.value])).toEqual([
      ["versements", 14544],
      ["capitalRembourse", 6210],
      ["ajoutes", 16853],
      ["marches", 6278],
      ["interetsLivrets", 784],
      ["reval", 4500],
      ["crypto", -243],
    ]);
    expect(rows.reduce((t, r) => t + r.value, 0)).toBe(48926);
    expect(rows.find((r) => r.key === "reval")?.estimate).toBe(true);
    // Le prêt remboursé n'est pas de l'épargne versée : son propre groupe.
    expect(rows.find((r) => r.key === "versements")?.group).toBe("epargne");
    expect(rows.find((r) => r.key === "capitalRembourse")?.group).toBe("pret");
  });
});

// Le serveur compte un bien dès le premier jour de la courbe, à son premier relevé (history.rs
// value_at) : relevé après ce jour, il ne fait aucune marche. Démo : le studio d'Annecy de
// Camille, relevé le 28/05/2026, faisait −50 % d'effet marché sur l'objectif du foyer.
describe("bien relevé après le premier jour de la courbe", () => {
  const ups = [
    { id: "u1", property_id: "p", date: "2026-06-05", estimated_value: 350_000, crd: 267_000 },
    { id: "u2", property_id: "p", date: "2026-07-05", estimated_value: 350_000, crd: 266_000 },
  ];
  const data = {
    accounts: [],
    entries: [],
    account_history: {},
    properties: [{ id: "p", label: "Maison", purchase_price: 300_000, share: 1 }],
    property_updates: ups,
    history: [{ date: "2026-05-30", total: 83_000 }, { date: "2026-07-05", total: 84_000 }],
  };
  it("decompose : ni ajout, ni effet marché inventé", () => {
    const b = decompose(data, "2026-05-30", "2026-07-05");
    expect(b.addedPropertyIds).toEqual([]);
    expect(b.ajoutes).toBe(0);
    expect(b.capitalRembourse).toBe(1_000);
    expect(b.residu).toBe(0);
  });
  it("relevé d'avant le premier jour, période qui commence avant : le bien entre avec la courbe, c'est un ajout", () => {
    // Premier point d'un nouvel utilisateur : bien relevé en octobre, comptes saisis le 3 novembre.
    const late = {
      ...data,
      accounts: [{ id: "a", label: "Livret A", initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type: "livret_a" as const }],
      entries: [{ id: "e", account_id: "a", date: "2026-11-03", balance: 20_000, contribution: 0 }],
      account_history: { a: [{ date: "2026-11-03", total: 20_000 }, { date: "2026-11-15", total: 20_000 }] },
      property_updates: [{ id: "u", property_id: "p", date: "2026-10-20", estimated_value: 350_000, crd: 267_000 }],
      history: [{ date: "2026-11-03", total: 103_000 }, { date: "2026-11-15", total: 103_000 }],
    };
    const b = decompose(late, "2026-10-20", "2026-11-15", "2026-11-15");
    expect(b.addedPropertyIds).toEqual(["p"]);
    expect(b.ajoutes).toBe(103_000);
    expect(b.residu).toBe(0);
  });
  it("terrain au seul prix d'achat, période qui commence avant la courbe : un ajout, pas un effet marché", () => {
    const land = {
      ...data,
      properties: [{ id: "t", label: "Terrain", purchase_price: 50_000, share: 1 }],
      property_updates: [],
      history: [{ date: "2026-11-03", total: 50_000 }, { date: "2026-11-15", total: 50_000 }],
    };
    const b = decompose(land, "2026-10-20", "2026-11-15", "2026-11-15");
    expect(b.addedPropertyIds).toEqual(["t"]);
    expect(b.ajoutes).toBe(50_000);
    expect(b.residu).toBe(0);
  });
  it("apportsSeries : pas de marche au premier relevé", () => {
    expect(apportsSeries(data, "2026-05-30", "2026-07-05").map((p) => p.apports)).toEqual([83_000, 84_000]);
  });
});
