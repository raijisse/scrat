import { describe, it, expect } from "vitest";
import type { DashboardData } from "../../../types";
import camilleJson from "../../../utils/__tests__/fixtures/camille.all.json";
import samJson from "../../../utils/__tests__/fixtures/sam.all.json";
import { mergeProfiles } from "../../../utils/mergeProfiles";
import { breakdownRows, decompose } from "../../../utils/growth";
import {
  addedEvents,
  addedOn,
  alignPropertyUpdates,
  breakdownSub,
  classRows,
  envelopeRows,
  goalDateLabel,
  heroPeriodLabel,
  homeWindow,
  itemsLabel,
  listNames,
  periodComplement,
  pointSummary,
  sinceLabel,
  spanLabel,
  UNCLASSIFIED_KEY,
  waterfall,
} from "../homeModel";

// Foyer FICTIF de démo (Camille & Sam), les chiffres de la maquette premium.
const camille = camilleJson as unknown as DashboardData;
const sam = samJson as unknown as DashboardData;
const TODAY = "2026-11-11";
const foyer = (() => {
  const r = mergeProfiles([{ profileId: "camille", data: camille }, { profileId: "sam", data: sam }]);
  if (!r.ok) throw new Error("fusion impossible");
  return r.data;
})();
const profiles = [{ id: "camille", name: "Camille" }, { id: "sam", name: "Sam" }];

describe("homeWindow", () => {
  it("YTD part du 1er janvier", () => {
    expect(homeWindow("YTD", TODAY, "2025-01-03")).toEqual({ from: "2026-01-01", to: TODAY });
  });
  it("ramène une fenêtre plus longue que l'historique au premier jour suivi", () => {
    expect(homeWindow("1A", TODAY, "2026-03-15")).toEqual({ from: "2026-03-15", to: TODAY });
    expect(homeWindow("Tout", TODAY, "2025-01-03").from).toBe("2025-01-03");
  });
});

describe("libellés de période", () => {
  it("dit la date de départ, toujours avec l'année", () => {
    expect(sinceLabel("2026-01-01")).toBe("depuis le 1er janvier 2026");
    expect(sinceLabel("2025-01-03")).toBe("depuis le 3 janvier 2025");
  });
  it("complément du titre de la cascade", () => {
    expect(periodComplement("YTD", "2026-01-01", TODAY)).toBe("de 2026");
    expect(periodComplement("1M", "2026-10-11", TODAY)).toBe("depuis le 11 octobre 2026");
  });
  it("span « du … au … » : l'année une fois si elle ne change pas", () => {
    expect(spanLabel("2026-01-01", TODAY)).toBe("du 1er janv. au 11 nov. 2026");
    expect(spanLabel("2025-01-03", TODAY)).toBe("du 3 janv. 2025 au 11 nov. 2026");
  });
});

describe("heroPeriodLabel", () => {
  it("période couverte par l'historique : « depuis le … » daté", () => {
    expect(heroPeriodLabel("YTD", TODAY, "2025-01-03")).toBe("depuis le 1er janvier 2026");
    expect(heroPeriodLabel("1M", TODAY, "2025-01-03")).toBe("depuis le 11 octobre 2026");
  });
  it("période plus longue que l'historique : le dit sans ambiguïté", () => {
    expect(heroPeriodLabel("YTD", TODAY, "2026-05-30")).toBe("2026 · suivi depuis le 30 mai 2026");
    expect(heroPeriodLabel("1A", TODAY, "2026-05-30")).toBe("1 an · suivi depuis le 30 mai 2026");
    expect(heroPeriodLabel("3M", TODAY, "2026-09-01")).toBe("3 mois · suivi depuis le 1er septembre 2026");
  });
  it("« Tout » part toujours du début du suivi", () => {
    expect(heroPeriodLabel("Tout", TODAY, "2026-05-30")).toBe("depuis le 30 mai 2026");
  });
});

describe("pointSummary", () => {
  it("reprend la règle du badge (11 soldes : 10 comptes et 1 bien) et estime la durée", () => {
    const s = pointSummary(
      { accounts: foyer.accounts, entries: foyer.entries, properties: foyer.properties, propertyUpdates: foyer.property_updates },
      new Date(2026, 10, 11),
      TODAY,
    );
    expect(s).toMatchObject({ month: "novembre", accounts: 10, properties: 1, total: 11, minutes: 3 });
    expect(s.lastPoint).toBe("2026-10-03");
  });
  it("« Dernier point » = la date de la phrase récit : une saisie isolée ce mois-ci n'en est pas un", () => {
    const entries = [...foyer.entries, { ...foyer.entries[0], id: "isolee", date: "2026-11-09" }];
    const s = pointSummary(
      { accounts: foyer.accounts, entries, properties: foyer.properties, propertyUpdates: foyer.property_updates },
      new Date(2026, 10, 11),
      TODAY,
    );
    expect(s.lastPoint).toBe("2026-10-03");
  });
  it("itemsLabel accorde au pluriel", () => {
    expect(itemsLabel(10, 1)).toBe("10 comptes · 1 bien");
    expect(itemsLabel(1, 0)).toBe("1 compte");
  });
});

describe("envelopeRows — la répartition par enveloppes de la maquette", () => {
  it("six groupes triés par montant, l'immobilier en valeur nette", () => {
    const rows = envelopeRows(foyer.accounts, foyer.projection.per_account, foyer.net_worth.total_equity);
    expect(rows.map((r) => [r.label, Math.round(r.value)])).toEqual([
      ["Immobilier", 122990],
      ["Épargne réglementée", 54237],
      ["Bourse", 35484],
      ["Assurance-vie", 19960],
      ["Retraite & épargne salariale", 16862],
      ["Crypto", 1608],
    ]);
    expect(rows[0].pct).toBeCloseTo(48.97, 1);
    expect(rows.find((r) => r.key === "retraite")!.short).toBe("Retraite & salariale");
    // Une seule source : la somme des groupes est le patrimoine net.
    expect(rows.reduce((t, r) => t + r.value, 0)).toBeCloseTo(foyer.net_worth.total, 0);
  });
});

describe("classRows", () => {
  it("classes triées, « À classer » en dernier avec sa part", () => {
    const rows = classRows({
      total: 1000,
      slices: [
        { asset_class: "money_market", amount: 300, pct: 30 },
        { asset_class: "stocks", amount: 600, pct: 60 },
      ],
      unclassified: [{ id: "per", kind: "account", label: "PER", amount: 100 }],
    });
    expect(rows.map((r) => r.key)).toEqual(["stocks", "money_market", UNCLASSIFIED_KEY]);
    expect(rows.map((r) => Math.round(r.pct))).toEqual([60, 30, 10]);
    expect(rows[0].label).toBe("Actions");
  });
  it("vide sans allocation", () => {
    expect(classRows(null)).toEqual([]);
  });
});

describe("cascade — libellés et géométrie", () => {
  const b = decompose(foyer, "2026-01-01", TODAY);
  const ctx = { accounts: foyer.accounts, properties: foyer.properties, propertyUpdates: foyer.property_updates, profiles };

  it("nomme les comptes ajoutés avec leur titulaire", () => {
    expect(breakdownSub("ajoutes", b, ctx)).toBe("LDDS de Camille, LEP de Sam");
    expect(addedOn(b, foyer.account_history)).toBe("2026-01-03");
  });
  it("liste les enveloppes des marchés et les livrets", () => {
    expect(breakdownSub("marches", b, ctx)).toBe("PEA, CTO, AV, PER, PEE");
    expect(breakdownSub("interetsLivrets", b, ctx)).toMatch(/Livrets A/);
    expect(breakdownSub("versements", b, ctx)).toMatch(/^sur \d+ comptes$/);
    expect(breakdownSub("capitalRembourse", b, ctx)).toBe("prêt · Appartement Lyon 7e");
    expect(breakdownSub("reval", b, ctx)).toBe("estimation au 1er oct. 2026");
  });
  it("les barres flottent sur le cumul et le total va de 0 au delta", () => {
    const rows = breakdownRows(b);
    const total = rows.reduce((t, r) => t + r.value, 0);
    const { bars, total: tot } = waterfall(rows.map((r) => r.value), total);
    expect(bars[0].left).toBe(0);
    for (let i = 1; i < bars.length; i++) {
      if (rows[i].value > 0 && rows[i - 1].value > 0) {
        expect(bars[i].left).toBeCloseTo(bars[i - 1].left + bars[i - 1].width, 5);
      }
    }
    expect(tot.left).toBe(0);
    expect(tot.width).toBeLessThanOrEqual(100);
  });
  it("une part négative revient vers la gauche", () => {
    const { bars, total } = waterfall([100, -20], 80);
    expect(bars[0]).toEqual({ left: 0, width: 100 });
    expect(bars[1].left).toBeCloseTo(80, 5);
    expect(bars[1].width).toBeCloseTo(20, 5);
    expect(total).toEqual({ left: 0, width: 80 });
  });
  it("garde une largeur minimale aux parts minuscules", () => {
    const { bars } = waterfall([1000, 0.1], 1000.1);
    expect(bars[1].width).toBeGreaterThan(0.5);
    expect(bars[1].left + bars[1].width).toBeLessThanOrEqual(100);
  });
});

describe("addedEvents", () => {
  it("regroupe les ajouts du même jour en une annotation", () => {
    const b = decompose(foyer, "2026-01-01", TODAY);
    const ev = addedEvents(b, foyer.accounts, foyer.account_history, foyer.properties, foyer.property_updates);
    expect(ev).toEqual([{ date: "2026-01-03", label: "3 janv. 2026 : LDDS et LEP ajoutés" }]);
  });
  it("au singulier pour un seul compte", () => {
    const ev = addedEvents(
      { addedAccountIds: ["a"], addedPropertyIds: [], to: TODAY },
      [{ id: "a", label: "PEA" }],
      { a: [{ date: "2026-05-02", total: 10 }] },
      [],
      [],
    );
    expect(ev[0].label).toBe("2 mai 2026 : PEA ajouté");
  });
});

describe("alignPropertyUpdates — un bien est dans la courbe dès le 1er jour", () => {
  const ups = [
    { id: "u1", property_id: "p", date: "2026-06-05", estimated_value: 350_000, crd: 267_000 },
    { id: "u2", property_id: "p", date: "2026-07-05", estimated_value: 350_000, crd: 266_000 },
  ];
  it("recale le premier relevé au premier jour suivi (comme le backend)", () => {
    const out = alignPropertyUpdates(ups, "2026-05-30");
    expect(out).toHaveLength(3);
    expect(out[0]).toMatchObject({ property_id: "p", date: "2026-05-30", crd: 267_000 });
  });
  it("le bien n'est alors plus compté comme ajouté", () => {
    const data = {
      accounts: [],
      entries: [],
      history: [{ date: "2026-05-30", total: 83_000 }, { date: "2026-07-05", total: 84_000 }],
      account_history: {},
      properties: [{ id: "p", label: "Maison", purchase_price: 300_000, share: 1 }],
      property_updates: alignPropertyUpdates(ups, "2026-05-30"),
    };
    const b = decompose(data, "2026-05-30", "2026-07-05");
    expect(b.ajoutes).toBe(0);
    expect(b.capitalRembourse).toBe(1_000);
    expect(b.residu).toBe(0);
  });
  it("ne touche à rien quand le relevé précède l'historique", () => {
    expect(alignPropertyUpdates(ups, "2026-07-01")).toBe(ups);
  });
});

describe("petits formats", () => {
  it("listNames coupe au-delà de trois noms", () => {
    expect(listNames(["A", "B"])).toBe("A, B");
    expect(listNames(["A", "B", "C", "D"])).toBe("A, B et 2 autres");
  });
  it("goalDateLabel", () => {
    expect(goalDateLabel("2032-12-31")).toBe("fin 2032");
    expect(goalDateLabel("2032-06-30")).toBe("30 juin 2032");
    expect(goalDateLabel(null)).toBeNull();
  });
});
