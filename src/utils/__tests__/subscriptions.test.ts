import { describe, expect, it } from "vitest";
import type { Subscription } from "../../types";
import {
  byPayer, debitDate, debitDateFor, debitsOfMonth, monthStrip, nextDebit, parseSentence, totals, yearlyCost,
} from "../subscriptions";

const sub = (id: string, amount: number, every_months: number, debit_date: string, shared = false, label = id): Subscription => ({
  id, label, amount, every_months, debit_date, shared, modified_at: "2026-11-01T00:00:00Z",
});

describe("coût", () => {
  it("par an : le montant d'un prélèvement ramené à douze mois", () => {
    expect(yearlyCost(sub("netflix", 13.49, 1, "2026-11-17"))).toBe(161.88);
    expect(yearlyCost(sub("auto", 186, 3, "2026-10-15"))).toBe(744);
    expect(yearlyCost(sub("prime", 69.9, 12, "2026-12-14"))).toBe(69.9);
  });

  it("total par an et par mois", () => {
    const t = totals([sub("a", 10, 1, "2026-11-01"), sub("b", 120, 12, "2026-12-01")]);
    expect(t).toEqual({ yearly: 240, monthly: 20 });
    expect(totals([])).toEqual({ yearly: 0, monthly: 0 });
  });
});

describe("prélèvements", () => {
  it("un mensuel chaque mois, à son jour, ramené au dernier jour d'un mois court", () => {
    const s = sub("loyer", 10, 1, "2026-01-31");
    expect(debitDate(s, 2026, 3)).toBe("2026-03-31");
    expect(debitDate(s, 2026, 2)).toBe("2026-02-28");
    expect(debitDate(s, 2028, 2)).toBe("2028-02-29");
    expect(debitDate(s, 2025, 4)).toBe("2025-04-30");
  });

  it("un annuel ou un trimestriel seulement les mois de son rythme, avant comme après sa date", () => {
    const prime = sub("prime", 69.9, 12, "2026-12-14");
    expect(debitDate(prime, 2026, 12)).toBe("2026-12-14");
    expect(debitDate(prime, 2027, 12)).toBe("2027-12-14");
    expect(debitDate(prime, 2025, 12)).toBe("2025-12-14");
    expect(debitDate(prime, 2027, 1)).toBeNull();
    const auto = sub("auto", 186, 3, "2026-10-15");
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].filter((m) => debitDate(auto, 2027, m))).toEqual([1, 4, 7, 10]);
    expect(debitDate(auto, 2026, 7)).toBe("2026-07-15");
  });

  it("ceux d'un mois, par date puis par nom", () => {
    const subs = [
      sub("b", 10, 1, "2026-11-17", false, "Spotify"),
      sub("a", 10, 1, "2026-11-05", false, "Box"),
      sub("c", 10, 1, "2026-10-17", false, "Netflix"),
      sub("d", 70, 12, "2026-12-14", false, "Prime"),
    ];
    expect(debitsOfMonth(subs, 2026, 11).map((x) => [x.sub.label, x.date])).toEqual([
      ["Box", "2026-11-05"],
      ["Netflix", "2026-11-17"],
      ["Spotify", "2026-11-17"],
    ]);
    expect(debitsOfMonth(subs, 2026, 12).map((x) => x.sub.label)).toEqual(["Box", "Prime", "Netflix", "Spotify"]);
  });

  it("le total de chaque mois, sur douze mois à partir d'un mois", () => {
    const subs = [sub("a", 10, 1, "2026-11-05"), sub("prime", 70, 12, "2027-01-14")];
    const strip = monthStrip(subs, 2026, 11, 12);
    expect(strip).toHaveLength(12);
    expect(strip.slice(0, 4)).toEqual([
      { year: 2026, month: 11, total: 10 },
      { year: 2026, month: 12, total: 10 },
      { year: 2027, month: 1, total: 80 },
      { year: 2027, month: 2, total: 10 },
    ]);
    expect(strip[11]).toEqual({ year: 2027, month: 10, total: 10 });
  });

  it("le prochain prélèvement, aujourd'hui compris", () => {
    expect(nextDebit(sub("n", 1, 1, "2026-01-17"), "2026-11-17")).toBe("2026-11-17");
    expect(nextDebit(sub("n", 1, 1, "2026-01-17"), "2026-11-18")).toBe("2026-12-17");
    expect(nextDebit(sub("p", 1, 12, "2026-03-03"), "2026-11-27")).toBe("2027-03-03");
  });
});

describe("qui paie", () => {
  it("chaque personne, puis le commun ; en foyer, la personne est le profil qui porte l'abonnement", () => {
    const subs = [
      sub("camille:box", 40, 1, "2026-11-05", true),
      sub("camille:spotify", 10, 1, "2026-11-21"),
      sub("sam:deezer", 12, 1, "2026-11-03"),
      sub("sam:prime", 70, 12, "2026-12-14"),
    ];
    expect(byPayer(subs, "camille")).toEqual([
      { key: "camille", yearly: 120 },
      { key: "sam", yearly: 214 },
      { key: "shared", yearly: 480 },
    ]);
  });

  it("en vue profil (ids sans préfixe), le profil affiché ; rien pour un payeur sans abonnement", () => {
    expect(byPayer([sub("a", 10, 1, "2026-11-01")], "regis")).toEqual([{ key: "regis", yearly: 120 }]);
    expect(byPayer([], "regis")).toEqual([]);
  });
});

describe("date de prélèvement saisie", () => {
  it("mensuel : le prochain jour donné, dans un mois qui a ce jour", () => {
    expect(debitDateFor(17, null, 1, "2026-11-27")).toBe("2026-12-17");
    expect(debitDateFor(27, null, 1, "2026-11-27")).toBe("2026-11-27");
    expect(debitDateFor(31, null, 1, "2026-11-27")).toBe("2026-12-31");
  });

  it("annuel ou trimestriel : le prochain jour et mois donnés, sinon le prochain jour donné", () => {
    expect(debitDateFor(14, 12, 12, "2026-11-27")).toBe("2026-12-14");
    expect(debitDateFor(3, 3, 12, "2026-11-27")).toBe("2027-03-03");
    expect(debitDateFor(5, null, 12, "2026-11-27")).toBe("2026-12-05");
    expect(debitDateFor(31, 2, 12, "2026-11-27")).toBe("2027-02-28");
  });
});

describe("saisie en une phrase", () => {

  it("nom, montant et jour", () => {
    expect(parseSentence("Netflix 13,49 le 17")).toEqual({ label: "Netflix", amount: 13.49, day: 17 });
    expect(parseSentence("Forfait mobile 9.99€ le 1er")).toEqual({ label: "Forfait mobile", amount: 9.99, day: 1 });
  });

  it("rythme, mois et compte commun", () => {
    expect(parseSentence("Amazon Prime 69,90 par an le 14 déc")).toEqual({
      label: "Amazon Prime", amount: 69.9, every_months: 12, day: 14, month: 12,
    });
    expect(parseSentence("Assurance auto 186 € par trimestre le 15/10")).toEqual({
      label: "Assurance auto", amount: 186, every_months: 3, day: 15, month: 10,
    });
    expect(parseSentence("box 39,99 commun le 5")).toEqual({ label: "box", amount: 39.99, day: 5, shared: true });
    expect(parseSentence("Spotify 10,99 par mois")).toEqual({ label: "Spotify", amount: 10.99, every_months: 1 });
    expect(parseSentence("Antivirus 49,99 annuel le 3 mars")).toEqual({
      label: "Antivirus", amount: 49.99, every_months: 12, day: 3, month: 3,
    });
  });

  it("ce qui manque reste absent ; un jour hors du mois n'est pas un jour", () => {
    expect(parseSentence("Netflix")).toEqual({ label: "Netflix" });
    expect(parseSentence("")).toEqual({});
    expect(parseSentence("Gym 29,90 le 45")).toEqual({ label: "Gym le 45", amount: 29.9 });
  });
});
