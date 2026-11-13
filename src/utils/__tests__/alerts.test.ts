import { describe, it, expect } from "vitest";
import type { DashboardData } from "../../types";
import camilleJson from "./fixtures/camille.all.json";
import samJson from "./fixtures/sam.all.json";
import { mergeProfiles } from "../mergeProfiles";
import { accountName, buildInsights, isStaleReading, type Insight } from "../alerts";
import { richToText } from "../richText";

const camille = camilleJson as unknown as DashboardData;
const sam = samJson as unknown as DashboardData;
const TODAY = "2026-11-11";
const PROFILES = [{ id: "camille", name: "Camille" }, { id: "sam", name: "Sam" }];
const foyer = (() => {
  const r = mergeProfiles([{ profileId: "camille", data: camille }, { profileId: "sam", data: sam }]);
  if (!r.ok) throw new Error("fusion impossible");
  return r.data;
})();

const eur = (v: number) => `${Math.round(v).toLocaleString("fr-FR").replace(/\s/g, " ")} €`;
const sp = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");
const t = (i: Insight) => ({ title: sp(richToText(i.title, eur)), body: sp(richToText(i.body, eur)), tone: i.tone, href: i.href });

describe("isStaleReading — deux mois civils", () => {
  it.each([
    ["2026-09-03", true],   // 3 nov. dépassé
    ["2026-09-11", false],  // pile deux mois
    ["2026-10-03", false],
    [null, false],          // jamais saisi : pas un relevé périmé
  ])("%s → %s", (d, stale) => expect(isStaleReading(d, TODAY)).toBe(stale));
});

describe("accountName", () => {
  it("nomme le titulaire en foyer, avec élision", () => {
    const profiles = [...PROFILES, { id: "eve", name: "Ève" }];
    expect(accountName({ id: "sam:lep", label: "LEP" }, profiles)).toBe("LEP de Sam");
    expect(accountName({ id: "eve:pea", label: "PEA" }, profiles)).toBe("PEA d'Ève");
    expect(accountName({ id: "lep", label: "LEP" }, profiles)).toBe("LEP");
  });
});

describe("buildInsights — foyer fictif Camille & Sam au 11 nov. 2026", () => {
  const items = buildInsights(foyer, { today: TODAY, profiles: PROFILES });

  it("trie ambre d'abord, puis l'information", () => {
    expect(items.map((i) => i.id)).toEqual([
      "ceiling-full:sam:lep",
      "stale:many",
      "per-deadline",
      "maturity-soon:camille:av",
      "ceiling-near:camille:livret-a",
    ]);
  });

  it("plafond atteint : où verser ensuite, en une ligne", () => {
    expect(t(items[0])).toEqual({
      title: "LEP de Sam : plafond atteint",
      body: "Verse plutôt sur le Livret A de Sam (6 221 € de marge).",
      tone: "warn",
      href: "/patrimoine/sam%3Alep",
    });
  });

  it("relevés périmés regroupés, comptes à positions cotées exclus", () => {
    const s = t(items[1]);
    expect(s.title).toBe("3 comptes pas mis à jour depuis plus de 2 mois");
    expect(s.body).toBe("LDDS de Camille, LEP de Sam et PER Linxea de Camille.");
    expect(s.body).not.toMatch(/Crypto/); // BTC coté : valorisé sans relevé
    expect(s.href).toBe("/point");
  });

  it("PER sans plafond renseigné : on rappelle l'échéance, sans inventer de montant", () => {
    expect(t(items[2])).toEqual({
      title: "PER : versements déductibles jusqu'au 31 déc. 2026",
      body: "1 000 € versés = 300 € d'impôt en moins (TMI 30 %).",
      tone: "info",
      href: "/fiscalite",
    });
  });

  it("échéance assurance-vie à moins de 12 mois", () => {
    const s = t(items[3]);
    expect(s.title).toBe("Assurance-vie Linxea de Camille : 8 ans dans 6 mois");
    expect(s.body).toBe("Le 1er juin 2027 : abattement de 4 600 €/an sur les gains retirés (9 200 € en couple).");
    expect(s.tone).toBe("info");
  });

  // La date suit le même rythme que la fiche du compte (versements + intérêts,
  // le plafond se lisant sur le solde) : l'alerte disait « mars 2028 » quand la
  // fiche du même Livret A annonçait « déc. 2027 » pour le même montant.
  it("livret presque plein : 89,999 % se lit 90 %, avec la date de remplissage", () => {
    expect(t(items[4])).toEqual({
      title: "Livret A de Camille rempli à 90 %",
      body: "Reste 2 295 € · plein vers déc. 2027.",
      tone: "info",
      href: "/patrimoine/camille%3Alivret-a",
    });
  });

  // Revue lot 5 : Objectifs prenait les plans, la fiche et l'alerte gardaient le rythme moyen.
  it("livret presque plein avec un versement programmé : la date suit le plan", () => {
    const plan = {
      id: "camille:v", account_id: "camille:livret-a", kind: "deposit" as const, amount: 2295, day_of_month: 5,
      start_date: "2026-11-01", paused: false, fees: { fixed: 0, pct: 0, min: 0 }, label: "", modified_at: "",
    };
    const withPlan = buildInsights({ ...foyer, plans: [plan] }, { today: TODAY, profiles: PROFILES });
    expect(t(withPlan.find((i) => i.id === "ceiling-near:camille:livret-a")!).body).toBe("Reste 2 295 € · plein vers déc. 2026.");
    // Un plan en pause ne change rien.
    const paused = buildInsights({ ...foyer, plans: [{ ...plan, paused: true }] }, { today: TODAY, profiles: PROFILES });
    expect(t(paused.find((i) => i.id === "ceiling-near:camille:livret-a")!).body).toBe("Reste 2 295 € · plein vers déc. 2027.");
  });

  it("titre + une ligne : chaque texte tient en une phrase courte", () => {
    for (const i of items) {
      const body = richToText(i.body, eur);
      expect(body).not.toMatch(/[.!?]\s+[A-ZÀÂÉÈÊ]/); // une seule phrase
      expect(body.length).toBeLessThanOrEqual(90);
    }
  });

  it("limite le nombre d'éléments en gardant l'ordre", () => {
    expect(buildInsights(foyer, { today: TODAY, profiles: PROFILES, limit: 3 }).map((i) => i.id)).toEqual(
      items.slice(0, 3).map((i) => i.id),
    );
  });

  it("hors foyer, les ids ne sont pas préfixés et les noms restent nus", () => {
    const solo = buildInsights(camille, { today: TODAY });
    const stale = solo.find((i) => i.id === "stale:many")!;
    expect(richToText(stale.title, eur)).toBe("2 comptes pas mis à jour depuis plus de 2 mois");
    expect(richToText(stale.body, eur)).toBe("LDDS et PER Linxea.");
  });

  // Seuls les montants LÉGAUX (abattement de l'assurance-vie) restent en texte :
  // tout montant de l'utilisateur passe par une part { money } et se masque.
  it("aucun montant de l'utilisateur n'est écrit en dur (mode confidentialité)", () => {
    for (const i of items) {
      const masked = sp(richToText([...i.title, " ", ...i.body], () => "•••• €"))
        .replace("4 600 €", "")
        .replace("9 200 €", "");
      expect(masked).not.toMatch(/\d[\d\s]*€/);
    }
  });
});

describe("buildInsights — règles isolées", () => {
  const base: Parameters<typeof buildInsights>[0] = {
    accounts: [],
    entries: [],
    positions: [],
    envelope_summaries: [],
    maturities: [],
    ceiling_status: [],
    tax_savings: [],
    households: [],
    projection: { per_account: [], total_current: 0, total_target: 0, estimated_target_date: null },
  };
  const per = { id: "per", label: "PER", initial_balance: 0, target: 0, color: "#000", target_history: {}, envelope_type: "per" as const };

  it("PER : le reste déductible, ambre en fin d'année, « plafond estimé » si estimé", () => {
    const data = {
      ...base,
      accounts: [per],
      tax_savings: [{ household_id: "h", total_deductible: 0, total_saving: 0, per_declarant: [], marginal_rate: 0.3, complete: true }],
      ceiling_status: [
        {
          household_id: "h",
          mutualized: true,
          per_declarant: [{ profile_id: "a", mode: "estimated" as const, ceiling: 4710, used: 600, remaining: 4110, estimated: true }],
          pool_ceiling: 9420,
          pool_remaining: 8820,
        },
      ],
    };
    const [i] = buildInsights(data, { today: TODAY });
    expect(t(i)).toEqual({
      title: "PER : 8 820 € encore déductibles en 2026",
      body: "1 000 € versés = 300 € d'impôt en moins (TMI 30 %) · plafond estimé.",
      tone: "warn",
      href: "/fiscalite",
    });
    expect(buildInsights(data, { today: "2026-03-01" })[0].tone).toBe("info");
  });

  it("plafond commun PEA + PEA-PME", () => {
    const env = (id: string, type: "pea" | "pea_pme", amount: number) => ({
      account_id: id, envelope_type: type, label: type, plafond: type === "pea" ? 150000 : 225000,
      basis: "deposits" as const, basis_amount: amount, remaining: 0, pct: 0, near_limit: false,
    });
    const data = { ...base, envelope_summaries: [env("pea", "pea", 150000), env("pme", "pea_pme", 60000)] };
    const [i] = buildInsights(data, { today: TODAY });
    expect(t(i).title).toBe("PEA + PEA-PME : 93 % du plafond commun");
    expect(t(i).body).toBe("210 000 € versés sur 225 000 €.");
    // Sans PEA-PME, le plafond commun ne se pose pas.
    expect(buildInsights({ ...base, envelope_summaries: [env("pea", "pea", 150000)] }, { today: TODAY })).toEqual([]);
  });

  it("échéance atteinte récemment : ton « ok » (violet), jamais vert", () => {
    const data = {
      ...base,
      maturities: [{ account_id: "pea", envelope_type: "pea" as const, maturity_years: 5, matured: true, maturity_date: "2026-10-01", months_remaining: null, opening_year: 2021, needs_opening_date: false }],
    };
    const [i] = buildInsights(data, { today: TODAY });
    expect(i.tone).toBe("ok");
    expect(richToText(i.title, eur)).toBe("PEA : 5 ans atteints");
    expect(buildInsights({ ...data, maturities: [{ ...data.maturities[0], maturity_date: "2026-03-15" }] }, { today: TODAY })).toEqual([]);
  });

  it("un seul relevé périmé : nommé avec sa durée", () => {
    const data = {
      ...base,
      accounts: [{ ...per, id: "ldds", label: "LDDS", envelope_type: "ldds" as const }],
      entries: [{ id: "e", account_id: "ldds", date: "2026-01-03", contribution: 0, balance: 100 }],
    };
    const [i] = buildInsights(data, { today: TODAY });
    expect(t(i)).toEqual({
      title: "LDDS : pas mis à jour depuis 10 mois",
      body: "Dernier relevé le 3 janv. 2026.",
      tone: "warn",
      href: "/point",
    });
  });
});
