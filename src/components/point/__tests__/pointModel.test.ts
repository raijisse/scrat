import { describe, it, expect } from "vitest";
import type { Account, DashboardData, Entry, Position, Property, PropertyUpdate } from "../../../types";
import { mergeProfiles } from "../../../utils/mergeProfiles";
import { countPointItems } from "../../shell/pointItems";
import { currentOf } from "../../../utils/propertyEquity";
import camille from "../../../demo/fixtures/camille.json";
import sam from "../../../demo/fixtures/sam.json";
import {
  buildPointSteps, ceilingOverflow, formatElapsed, habitualSuggestion, nextAvgCost, personFirst, pointTitle, recurringDeposit, stepsByPerson,
  portfolioValue, quasiStable, recapRows, recapTiles, regularMonthly, shareStep, stepLabels, suggestCashContribution, suggestCrd, suggestPortfolioContribution,
  type CashStep, type OwnerCtx, type PointInput, type PortfolioStep, type PropertyStep, type QuietStep,
} from "../pointModel";

const NOW = new Date(2026, 10, 12); // 12 nov. 2026

const acc = (id: string, envelope_type: Account["envelope_type"], extra: Partial<Account> = {}): Account => ({
  id, label: id, initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type, ...extra,
});
const entry = (account_id: string, date: string, balance: number, contribution = 0): Entry => ({
  id: `${account_id}@${date}`, account_id, date, balance, contribution,
});

function foyerInput(): PointInput {
  const accounts = [
    acc("sam:cto", "cto"), acc("camille:pea", "pea"), acc("camille:livret-a", "livret_a"),
    acc("sam:livret-a", "livret_a"), acc("camille:av", "assurance_vie"), acc("camille:fresh", "ldds"),
  ];
  const entries = [
    entry("sam:cto", "2026-10-03", 75), entry("camille:pea", "2026-10-03", 130),
    entry("camille:livret-a", "2026-10-03", 20654.8), entry("sam:livret-a", "2026-10-03", 16728.8),
    entry("camille:av", "2026-09-03", 19959.99), entry("camille:fresh", "2026-11-05", 500),
  ];
  const positions: Position[] = [
    { id: "camille:p1", account_id: "camille:pea", ticker: "CW8.PA", label: "MSCI World", shares: 25, avg_cost: 400, shares_history: [] },
    { id: "sam:p2", account_id: "sam:cto", ticker: "VWCE.DE", label: "All-World", shares: 62, avg_cost: 100, shares_history: [] },
  ];
  const properties: Property[] = [
    { id: "camille:apt", label: "Appartement Lyon 7e", purchase_price: 298000, share: 0.5 },
    { id: "sam:apt", label: "Appartement Lyon 7e", purchase_price: 298000, share: 0.5 },
  ];
  const propertyUpdates: PropertyUpdate[] = [
    { id: "u1", property_id: "camille:apt", date: "2026-07-01", estimated_value: 321000, crd: 201580 },
    { id: "u2", property_id: "camille:apt", date: "2026-10-01", estimated_value: 322500, crd: 199510 },
    { id: "u3", property_id: "sam:apt", date: "2026-10-01", estimated_value: 322500, crd: 199510 },
  ];
  return {
    accounts, entries, positions, properties, propertyUpdates,
    portfolios: {
      "camille:pea": { lines: [{ position: positions[0], current_price: 711.81, change_pct: null, market_value: null, unrealized_gain: null, unrealized_gain_pct: null }], total_cost: 0, total_value: 0, total_gain: 0, total_gain_pct: 0 },
    },
    envelopeSummaries: [{ account_id: "camille:livret-a", envelope_type: "livret_a", label: "", plafond: 22950, basis: "balance", basis_amount: 20654.8, remaining: 0, pct: 90, near_limit: true }],
    projection: { per_account: [{ account_id: "camille:av", current_balance: 0, target: 0, monthly_avg_contribution: 150, monthly_avg_gain: 0, estimated_target_date: null, on_track: true }], total_current: 0, total_target: 0, estimated_target_date: null },
  };
}

const FOYER: OwnerCtx = { isFoyer: true, profileId: "camille", memberOrder: ["camille", "sam"] };

describe("S1 — ce qui revient, tous les 1, 2, 3, 6 ou 12 mois", () => {
  const demo = (p: unknown) => (p as { entries: Entry[] }).entries;

  it("la démo : 300 € chaque mois sur le Livret A de Sam, 200 € chaque trimestre sur le PER de Camille", () => {
    expect(recurringDeposit(demo(sam), "livret-a", "2026-11-25")).toEqual({ amount: 300, every: 1, day: 3, next: "2026-12-03" });
    expect(recurringDeposit(demo(camille), "per", "2026-11-25")).toEqual({ amount: 200, every: 3, day: 3, next: "2026-12-03" });
    expect(recurringDeposit(demo(camille), "livret-a", "2026-11-25")).toEqual({ amount: 250, every: 2, day: 3, next: "2026-12-03" });
    // Le LEP et le LDDS, sans versement : rien.
    expect(recurringDeposit(demo(sam), "lep", "2026-11-25")).toBeNull();
  });

  it("un compte programmé ne propose pas son versement habituel : ses échéances disent quand il est versé", () => {
    const av = (programmed?: Set<string>) =>
      buildPointSteps({ ...foyerInput(), programmed }, FOYER, NOW).find((s) => s.key === "camille:av") as CashStep;
    expect(av().habitualMonthly).toBe(150);
    expect(av(new Set(["camille:av"])).habitualMonthly).toBe(0);
  });

  it("une prime annuelle ; des montants qui changent, un versement en retard : rien", () => {
    const pee = [entry("pee", "2025-04-03", 9000, 1800), entry("pee", "2026-04-03", 11429, 1800)];
    expect(recurringDeposit(pee, "pee", "2026-11-25")).toEqual({ amount: 1800, every: 12, day: 3, next: "2027-04-03" });
    const varied = [entry("a", "2026-08-03", 0, 300), entry("a", "2026-09-03", 0, 320), entry("a", "2026-10-03", 0, 300)];
    expect(recurringDeposit(varied, "a", "2026-11-25")).toBeNull();
    const stale = [entry("a", "2026-03-03", 0, 300), entry("a", "2026-04-03", 0, 300), entry("a", "2026-05-03", 0, 300)];
    expect(recurringDeposit(stale, "a", "2026-11-25")).toBeNull();
    // Le 31 : le dernier jour du mois.
    const endOfMonth = [entry("a", "2026-08-31", 0, 50), entry("a", "2026-09-30", 0, 50), entry("a", "2026-10-31", 0, 50)];
    expect(recurringDeposit(endOfMonth, "a", "2026-11-25")).toMatchObject({ every: 1, day: 0, next: "2026-11-30" });
  });
});

describe("S3 — une étape « Sans mouvement »", () => {
  const merged = () => {
    const m = mergeProfiles([
      { profileId: "camille", data: camille as unknown as DashboardData },
      { profileId: "sam", data: sam as unknown as DashboardData },
    ]);
    if (!m.ok) throw new Error("fusion");
    const d = m.data;
    return {
      accounts: d.accounts, entries: d.entries, positions: d.positions, portfolios: d.portfolios, properties: d.properties,
      propertyUpdates: d.property_updates, envelopeSummaries: d.envelope_summaries, projection: d.projection,
    } satisfies PointInput;
  };
  const DEMO_FOYER: OwnerCtx = { isFoyer: true, profileId: "camille", memberOrder: ["camille", "sam"] };

  it("la démo du foyer : le LDDS de Camille et le LEP de Sam, réunis en une étape finale, chacun avec son solde", () => {
    const steps = buildPointSteps(merged(), DEMO_FOYER, new Date(2026, 10, 25));
    const last = steps[steps.length - 1] as QuietStep;
    expect(last).toMatchObject({ kind: "quiet", key: "sans-mouvement", label: "Sans mouvement", owners: ["camille", "sam"] });
    expect(last.lines.map((l) => [l.accountId, l.lastCash])).toEqual([["camille:ldds", 6553.6], ["sam:lep", 10300]]);
    expect(steps.some((s) => s.key === "camille:ldds" || s.key === "sam:lep")).toBe(false);
    expect(steps).toHaveLength(10); // 10 comptes + l'appartement, deux réunis en une
  });

  it("jamais un compte qui attend des intérêts (janvier) ; seul, un compte garde son étape", () => {
    const jan = buildPointSteps(merged(), DEMO_FOYER, new Date(2027, 0, 5));
    expect(jan.some((s) => s.kind === "quiet")).toBe(false);
    const profile = buildPointSteps(
      { ...merged(), accounts: merged().accounts.filter((a) => a.id.startsWith("camille:")) },
      DEMO_FOYER,
      new Date(2026, 10, 25),
    );
    expect(profile.some((s) => s.kind === "quiet")).toBe(false);
  });

  it("deux relevés sans versement de suite : sans mouvement ; un versement au dernier : non", () => {
    const step = (entries: Entry[]) => buildPointSteps(
      { accounts: [acc("a", "livret_a"), acc("b", "ldds")], entries, positions: [], portfolios: {}, properties: [], propertyUpdates: [] },
      { isFoyer: false, profileId: "p", memberOrder: ["p"] },
      NOW,
    );
    const still = [entry("a", "2026-09-03", 100), entry("a", "2026-10-03", 100), entry("b", "2026-09-03", 50), entry("b", "2026-10-03", 50)];
    expect(step(still).map((s) => s.kind)).toEqual(["quiet"]);
    const moved = [...still.slice(0, 3), entry("b", "2026-10-03", 80, 30)];
    expect(step(moved).map((s) => s.kind)).toEqual(["cash", "cash"]);
    // Un seul relevé, du mois dernier : pas encore passé, pas encore réuni.
    expect(step([entry("a", "2026-10-03", 100), entry("b", "2026-10-03", 50)]).map((s) => s.kind)).toEqual(["cash", "cash"]);
  });
});

describe("C2 — le point à deux : mes comptes d'abord", () => {
  it("sur le téléphone de Sam, ses comptes ouvrent le point ; le bien commun reste à la fin, Sam en tête", () => {
    const steps = buildPointSteps(foyerInput(), { ...FOYER, stepOrder: personFirst(FOYER.memberOrder, "sam") }, NOW);
    expect(steps.map((s) => s.key)).toEqual([
      "sam:livret-a", "sam:cto", "camille:livret-a", "camille:pea", "camille:av", "bien:appartement lyon 7e",
    ]);
    expect(steps[5].owners).toEqual(["sam", "camille"]);
  });

  it("« Sam 3 · Camille 3 » : un bien commun compte pour la personne de l'appareil", () => {
    const order = personFirst(["camille", "sam"], "sam");
    const steps = buildPointSteps(foyerInput(), { ...FOYER, stepOrder: order }, NOW);
    expect(stepsByPerson(steps, order)).toEqual([{ profileId: "sam", count: 3 }, { profileId: "camille", count: 3 }]);
  });

  it("personne inconnue (ou hors du foyer) : l'ordre du foyer", () => {
    expect(personFirst(["camille", "sam"], "")).toEqual(["camille", "sam"]);
    expect(personFirst(["camille", "sam"], "bianca")).toEqual(["camille", "sam"]);
    expect(personFirst(["camille", "sam"], "sam")).toEqual(["sam", "camille"]);
  });
});

describe("buildPointSteps", () => {
  it("garde les comptes périmés de chaque profil, puis le bien commun en une étape", () => {
    const steps = buildPointSteps(foyerInput(), FOYER, NOW);
    expect(steps.map((s) => s.key)).toEqual([
      "camille:livret-a", "camille:pea", "camille:av", "sam:livret-a", "sam:cto", "bien:appartement lyon 7e",
    ]);
  });

  it("compte exactement ce que compte le badge de la sidebar (même règle)", () => {
    const input = foyerInput();
    const steps = buildPointSteps(input, FOYER, NOW);
    expect(steps.length).toBe(countPointItems(input, NOW).total);
  });

  it("type les étapes : positions → portefeuille au cours du jour, sinon solde ; bien → valeur + CRD", () => {
    const steps = buildPointSteps(foyerInput(), FOYER, NOW);
    const pea = steps.find((s) => s.key === "camille:pea") as PortfolioStep;
    expect(pea.kind).toBe("portfolio");
    expect(pea.localId).toBe("pea");
    expect(pea.positions[0]).toMatchObject({ localId: "p1", price: 711.81, shares: 25 });
    expect(pea.value).toBeCloseTo(130 + 25 * 711.81);
    const livret = steps.find((s) => s.key === "camille:livret-a") as CashStep;
    expect(livret).toMatchObject({ kind: "cash", profileId: "camille", localId: "livret-a", ceilingPct: 90, ambiguous: false });
    const apt = steps[steps.length - 1] as PropertyStep;
    expect(apt.refs.map((r) => [r.profileId, r.localId])).toEqual([["camille", "apt"], ["sam", "apt"]]);
    expect(apt.share).toBe(1);
    expect(apt.owners).toEqual(["camille", "sam"]);
    expect([apt.lastCrd, apt.loanCrd]).toEqual([199510, null]);
  });

  it("une AV est ambiguë (écart = versements + marché) ; un livret ne l'est qu'en passant le 1er janvier", () => {
    const steps = buildPointSteps(foyerInput(), FOYER, NOW);
    expect((steps.find((s) => s.key === "camille:av") as CashStep).ambiguous).toBe(true);
    const jan = buildPointSteps(foyerInput(), FOYER, new Date(2027, 0, 8));
    expect((jan.find((s) => s.key === "camille:livret-a") as CashStep).ambiguous).toBe(true);
    // S2 : les intérêts confirmés au 31/12 (une saisie ce jour-là) sont dans le solde : plus d'ambiguïté.
    const paid = foyerInput();
    paid.entries.push(entry("camille:livret-a", "2026-12-31", 21000));
    const after = buildPointSteps(paid, FOYER, new Date(2027, 0, 8));
    expect((after.find((s) => s.key === "camille:livret-a") as CashStep).ambiguous).toBe(false);
  });

  it("bien commun : reste à faire tant qu'une des copies n'a pas son relevé du mois, et s'écrit chez chacun", () => {
    // Régression e2e : un point en vue profil (Régis) réestime SA copie du bien
    // commun ; le point du foyer ne le proposait plus, la copie d'Eva restait
    // sur l'ancienne valeur et le foyer additionnait deux estimations différentes.
    const input = foyerInput();
    input.propertyUpdates = [...input.propertyUpdates, { id: "u4", property_id: "sam:apt", date: "2026-11-05", estimated_value: 330000, crd: 199000 }];
    const steps = buildPointSteps(input, FOYER, NOW);
    const apt = steps.find((s) => s.kind === "property") as PropertyStep;
    expect(apt).toBeDefined();
    expect(apt.refs.map((r) => r.profileId)).toEqual(["camille", "sam"]);
    // Pré-rempli avec le relevé le plus récent (celui de Sam).
    expect([apt.lastDate, apt.lastValue, apt.lastCrd]).toEqual(["2026-11-05", 330000, 199000]);
    expect(steps.length).toBe(countPointItems(input, NOW).total);
    // Les deux copies relevées ce mois-ci : plus rien à faire.
    input.propertyUpdates.push({ id: "u5", property_id: "camille:apt", date: "2026-11-06", estimated_value: 330000, crd: 199000 });
    expect(buildPointSteps(input, FOYER, NOW).some((s) => s.kind === "property")).toBe(false);
    expect(countPointItems(input, NOW).properties).toBe(0);
  });

  it("bien commun : copies divergentes le même jour, la copie de référence de la fiche (le profil courant) pré-remplit", () => {
    // Incident du 12/11/2026 : point du foyer à 15 h 54 (deux copies, CRD
    // 261 526), correction à 19 h 45 depuis la fiche de Régis (sa copie, 262 034).
    // Concaténés comme mergeProfiles, profil courant d'abord.
    const props: Property[] = [
      { id: "regis:rp", label: "Résidence principale", purchase_price: 300000, share: 0.55 },
      { id: "eva:rp", label: "Résidence principale", purchase_price: 300000, share: 0.45 },
    ];
    const u = (id: string, property_id: string, date: string, crd: number): PropertyUpdate => ({ id, property_id, date, estimated_value: 350000, crd });
    const propertyUpdates = [
      u("r1", "regis:rp", "2026-10-28", 262034.49), u("r2", "regis:rp", "2026-11-12", 262034),
      u("e1", "eva:rp", "2026-10-28", 262034.49), u("e2", "eva:rp", "2026-11-12", 261526),
    ];
    const input: PointInput = { accounts: [], entries: [], positions: [], portfolios: {}, properties: props, propertyUpdates };
    const ctx: OwnerCtx = { isFoyer: true, profileId: "regis", memberOrder: ["regis", "eva"] };
    const step = buildPointSteps(input, ctx, new Date(2026, 11, 5)).find((s) => s.kind === "property") as PropertyStep;
    expect(step.lastCrd).toBe(currentOf({ properties: props, property_updates: propertyUpdates }, "regis:rp").crd);
    expect(step.lastCrd).toBe(262034);
  });

  it("une ligne vendue (0 part, gardée pour son historique) n'est pas proposée", () => {
    const input = foyerInput();
    input.positions = [...input.positions, { id: "camille:p9", account_id: "camille:pea", ticker: "GLE.PA", label: "SG", shares: 0, avg_cost: 70, shares_history: [] }];
    const pea = buildPointSteps(input, FOYER, NOW).find((s) => s.key === "camille:pea") as PortfolioStep;
    expect(pea.positions.map((p) => p.ticker)).toEqual(["CW8.PA"]);
  });

  it("`all` reprend aussi ce qui est à jour (refaire le point)", () => {
    expect(buildPointSteps(foyerInput(), FOYER, NOW, true).map((s) => s.key)).toContain("camille:fresh");
  });

  it("en périmètre profil, les ids restent bruts et le profil est celui affiché", () => {
    const input: PointInput = { ...foyerInput(), accounts: [acc("pea", "pea")], entries: [], positions: [], properties: [], propertyUpdates: [], portfolios: {} };
    const [s] = buildPointSteps(input, { isFoyer: false, profileId: "regis", memberOrder: ["regis"] }, NOW) as CashStep[];
    expect(s).toMatchObject({ profileId: "regis", localId: "pea", lastDate: null });
  });
});

describe("regularMonthly", () => {
  const e = (date: string, contribution: number) => entry("pee", date, 0, contribution);
  it("versement dans au moins 3 des 4 derniers mois pleins : la médiane des mois versés", () => {
    expect(regularMonthly([e("2026-07-03", 100), e("2026-08-03", 150), e("2026-10-03", 900)], "pee", NOW)).toBe(150);
    expect(regularMonthly([e("2026-07-03", 100), e("2026-08-03", 100), e("2026-09-03", 100), e("2026-10-03", 100)], "pee", NOW)).toBe(100);
  });
  it("deux saisies le même mois s'additionnent ; le mois en cours ne compte pas", () => {
    expect(regularMonthly([e("2026-08-03", 50), e("2026-08-20", 50), e("2026-09-03", 100), e("2026-10-03", 100)], "pee", NOW)).toBe(100);
    expect(regularMonthly([e("2026-09-03", 100), e("2026-10-03", 100), e("2026-11-02", 100)], "pee", NOW)).toBe(0);
  });
  it("une prime annuelle, des versements épars ou des retraits : pas réguliers", () => {
    expect(regularMonthly([e("2026-03-15", 10668)], "pee", NOW)).toBe(0);
    expect(regularMonthly([e("2026-07-03", 100), e("2026-09-03", 100)], "pee", NOW)).toBe(0);
    expect(regularMonthly([e("2026-07-03", -100), e("2026-08-03", -100), e("2026-09-03", -100)], "pee", NOW)).toBe(0);
    expect(regularMonthly([e("2026-07-03", 100), e("2026-08-03", 100), e("2026-09-03", 100)], "autre", NOW)).toBe(0);
  });
});

describe("ceilingOverflow", () => {
  const livret = buildPointSteps(foyerInput(), FOYER, NOW).find((s) => s.key === "camille:livret-a") as CashStep;
  it("livret (plafond sur le solde) : ce que le versement ferait dépasser, sinon 0", () => {
    expect(livret.ceiling).toEqual({ plafond: 22950, basis: "balance", amount: 20654.8 });
    expect(ceilingOverflow(livret, 2000)).toBe(0);
    expect(ceilingOverflow(livret, 3000)).toBeCloseTo(704.8, 2);
    // Pas de versement (les intérêts peuvent dépasser le plafond) : rien à dire.
    expect(ceilingOverflow(livret, 0)).toBe(0);
    expect(ceilingOverflow(livret, -500)).toBe(0);
  });
  it("LEP déjà au plafond : tout versement le dépasse", () => {
    const lep = { ...livret, lastCash: 10000, ceiling: { plafond: 10000, basis: "balance" as const, amount: 10000 } };
    expect(ceilingOverflow(lep, 100)).toBe(100);
  });
  it("plafond sur les versements (PEA) : cumul versé + versement", () => {
    const pea = { ...livret, ceiling: { plafond: 150000, basis: "deposits" as const, amount: 149500 } };
    expect(ceilingOverflow(pea, 400)).toBe(0);
    expect(ceilingOverflow(pea, 800)).toBe(300);
  });
  it("sans plafond : jamais", () => {
    expect(ceilingOverflow({ ...livret, ceiling: null }, 1e6)).toBe(0);
  });
});

describe("pré-remplissages", () => {
  const steps = buildPointSteps(foyerInput(), FOYER, NOW);
  const livret = steps.find((s) => s.key === "camille:livret-a") as CashStep;
  const av = steps.find((s) => s.key === "camille:av") as CashStep;
  const pea = steps.find((s) => s.key === "camille:pea") as PortfolioStep;
  const apt = steps[steps.length - 1] as PropertyStep;

  it("livret : tout l'écart est un versement (ou un retrait)", () => {
    expect(suggestCashContribution(livret, 20954.8, "2026-11-12")).toEqual({ ecart: 300, contribution: 300 });
    expect(suggestCashContribution(livret, 20454.8, "2026-11-12")).toEqual({ ecart: -200, contribution: -200 });
    expect(suggestCashContribution(livret, 20654.8, "2026-11-12")).toEqual({ ecart: 0, contribution: 0 });
  });

  it("écart ambigu sans versements réguliers : 0 pré-rempli, le versement habituel en suggestion", () => {
    // Régression : un PEE à UNE prime annuelle se voyait proposer « 889 € versés »
    // à chaque point ; taper le nouveau solde enregistrait un faux versement.
    expect(av.regularMonthly).toBe(0);
    expect(suggestCashContribution(av, 20400, "2026-11-12")).toEqual({ ecart: 440.01, contribution: 0 });
    // 3 sept. → 12 nov. ≈ 2 mois × 150 € : proposé, à accepter d'un geste.
    expect(habitualSuggestion(av, "2026-11-12")).toBe(300);
    expect(habitualSuggestion(livret, "2026-11-12")).toBe(0);
  });

  it("écart ambigu avec versements réguliers : leur médiane × mois écoulés, pré-remplie", () => {
    const input = foyerInput();
    input.entries = [
      ...input.entries.filter((e) => e.account_id !== "camille:av"),
      entry("camille:av", "2026-07-03", 19500, 150), entry("camille:av", "2026-08-03", 19700, 150),
      entry("camille:av", "2026-09-03", 19959.99, 170),
    ];
    const s = buildPointSteps(input, FOYER, NOW).find((x) => x.key === "camille:av") as CashStep;
    expect(s.regularMonthly).toBe(150);
    expect(suggestCashContribution(s, 20400, "2026-11-12")).toEqual({ ecart: 440.01, contribution: 300 });
    // Déjà pré-rempli : pas de suggestion en plus.
    expect(habitualSuggestion(s, "2026-11-12")).toBe(0);
  });

  it("portefeuille : versé = hausse des liquidités + achats au cours du jour", () => {
    expect(suggestPortfolioContribution(pea, 657, [25])).toBe(527);
    expect(suggestPortfolioContribution(pea, 657, [26])).toBeCloseTo(527 + 711.81);
    // Achat payé par les liquidités : rien de versé.
    expect(suggestPortfolioContribution(pea, 130 - 711.81, [26])).toBe(0);
    expect(portfolioValue(657, pea.positions, [26])).toBeCloseTo(657 + 26 * 711.81);
  });

  it("PRU : un renfort au cours du jour, une vente ne le change pas", () => {
    const p = pea.positions[0];
    expect(nextAvgCost(p, 26)).toBeCloseTo((25 * 400 + 711.81) / 26);
    expect(nextAvgCost(p, 20)).toBe(400);
  });

  it("pas du stepper : une part, ou la décimale saisie", () => {
    expect(shareStep(25)).toBe(1);
    expect(shareStep(0.024)).toBeCloseTo(0.001);
  });

  it("CRD sans prêt : le dernier relevé tel quel, jamais une part de mensualité au prorata des jours", () => {
    // Incident du 12/11/2026 : relevés mensuels le 28, CRD −985 € à chaque
    // échéance ; le point proposait 15 jours de « remboursement » (≈ −500 €)
    // alors qu'un CRD ne baisse qu'à l'échéance.
    expect(suggestCrd(apt)).toBe(199510);
    const monthly = foyerInput();
    monthly.propertyUpdates = [
      { id: "m1", property_id: "camille:apt", date: "2026-08-28", estimated_value: 350000, crd: 264004.47 },
      { id: "m2", property_id: "camille:apt", date: "2026-09-28", estimated_value: 350000, crd: 263019.48 },
      { id: "m3", property_id: "camille:apt", date: "2026-10-28", estimated_value: 350000, crd: 262034.49 },
      { id: "m4", property_id: "sam:apt", date: "2026-10-28", estimated_value: 350000, crd: 262034.49 },
    ];
    const step = buildPointSteps(monthly, FOYER, NOW).find((s) => s.kind === "property") as PropertyStep;
    expect(step.loanCrd).toBeNull();
    expect(suggestCrd(step)).toBe(262034.49);
  });
});

describe("intro et récap", () => {
  it("titre", () => {
    expect(pointTitle(NOW)).toBe("Point de novembre");
    expect(pointTitle(new Date(2026, 9, 1))).toBe("Point d'octobre");
    expect(pointTitle(new Date(2026, 7, 1))).toBe("Point d'août");
    expect(formatElapsed(108_000)).toBe("1 min 48 s");
    expect(formatElapsed(4_200)).toBe("4 s");
  });

  it("tuiles = parts de la phrase récit (même arrondi), comptes ajoutés seulement s'il y en a", () => {
    const b = { epargne: 927.4, capitalRembourse: 0, ajoutes: 0, valorisation: 173.8, residu: 0, delta: 1101.2 };
    expect(recapTiles(b)).toEqual([{ key: "epargne", value: 927 }, { key: "marche", value: 174 }]);
    expect(recapTiles({ ...b, ajoutes: 500, delta: 1601.2 }).map((t) => t.key)).toEqual(["epargne", "marche", "ajoutes"]);
  });

  it("le prêt remboursé a sa tuile, à part de l'épargne versée", () => {
    const b = { epargne: 600, capitalRembourse: 953.4, ajoutes: 0, valorisation: 120, residu: 0, delta: 1673.4 };
    expect(recapTiles(b)).toEqual([{ key: "epargne", value: 600 }, { key: "pret", value: 953 }, { key: "marche", value: 120 }]);
  });

  it("récap : aucun capital remboursé sans échéance dans la période (CRD tenu entre deux relevés)", () => {
    const studio: Property[] = [{ id: "s", label: "Studio", purchase_price: 168000, share: 1 }];
    const u = (id: string, date: string, crd: number): PropertyUpdate => ({ id, property_id: "s", date, estimated_value: 350000, crd });
    const ups = [u("a", "2026-10-28", 262034.49), u("b", "2026-11-12", 262034.49), u("c", "2026-12-10", 261049.5)];
    const input: PointInput = { accounts: [], entries: [], positions: [], portfolios: {}, properties: studio, propertyUpdates: ups };
    const step = buildPointSteps(input, { isFoyer: false, profileId: "x", memberOrder: ["x"] }, new Date(2026, 11, 10), true)
      .find((s) => s.kind === "property")!;
    const equity = { properties: studio, property_updates: ups };
    // Le remboursement se lit au relevé qui le constate (10/12), en entier :
    // jamais une fraction au prorata des jours (351,78 € avant le correctif).
    const saved = (from: string, to: string) => recapRows([step], { from, to, perAccount: [] }, equity)[0].saved;
    expect(saved("2026-11-30", "2026-12-10")).toBeCloseTo(984.99, 6);
    expect(saved("2026-11-12", "2026-11-30")).toBe(0);
  });

  it("récap : un bien relevé après le premier jour de la courbe y est compté depuis ce jour", () => {
    const house: Property[] = [{ id: "s", label: "Maison", purchase_price: 300000, share: 1 }];
    const u = (id: string, date: string, crd: number): PropertyUpdate => ({ id, property_id: "s", date, estimated_value: 350000, crd });
    const ups = [u("a", "2026-06-05", 267000), u("b", "2026-07-05", 266000)];
    const input: PointInput = { accounts: [], entries: [], positions: [], portfolios: {}, properties: house, propertyUpdates: ups };
    const step = buildPointSteps(input, { isFoyer: false, profileId: "x", memberOrder: ["x"] }, new Date(2026, 6, 5), true)
      .find((s) => s.kind === "property")!;
    const row = recapRows([step], { from: "2026-05-30", to: "2026-07-05", perAccount: [] }, { properties: house, property_updates: ups }, "2026-05-30")[0];
    expect(row.saved).toBe(1000);
    expect(row.market).toBe(0);
  });

  it("récap : point d'avant le premier jour de la courbe, le bien y entre comme un compte ajouté", () => {
    const house: Property[] = [{ id: "s", label: "Maison", purchase_price: 300000, share: 1 }];
    const u = (id: string, date: string, crd: number): PropertyUpdate => ({ id, property_id: "s", date, estimated_value: 300000, crd });
    const ups = [u("a", "2026-10-01", 200000), u("b", "2026-11-15", 199000)];
    const input: PointInput = { accounts: [], entries: [], positions: [], portfolios: {}, properties: house, propertyUpdates: ups };
    const step = buildPointSteps(input, { isFoyer: false, profileId: "x", memberOrder: ["x"] }, new Date(2026, 10, 15), true)
      .find((s) => s.kind === "property")!;
    const row = recapRows([step], { from: "2026-10-01", to: "2026-11-15", perAccount: [] }, { properties: house, property_updates: ups }, "2026-11-03")[0];
    expect(row).toMatchObject({ delta: 101000, saved: 1000, market: 0, unchanged: false });
  });

  it("quasi stable : moins de 0,1 % du patrimoine en mouvement brut (pas de barre pleine rouge pour −9 €)", () => {
    const b = { epargne: 0, capitalRembourse: 0, ajoutes: 0, valorisation: -9.2, residu: 0, delta: -9.2, start: 251150 };
    expect(quasiStable(b)).toBe(true);
    // Mouvement brut : +1 000 € versés et −990 € de marché, ce n'est pas « stable ».
    expect(quasiStable({ ...b, epargne: 1000, valorisation: -990, delta: 10 })).toBe(false);
    expect(quasiStable({ ...b, start: 1000 })).toBe(false);
    expect(quasiStable({ ...b, valorisation: 0, delta: 0 })).toBe(true);
  });
});

// Récap du foyer : « Livret A, LDDS, …, Livret A inchangés » ne disait pas
// de qui était chaque Livret A.
describe("stepLabels", () => {
  const names = (id: string) => ({ camille: "Camille", sam: "Sam" })[id] ?? id;
  const s = (label: string, owners: string[]) => ({ label, owners });
  it("en foyer, un libellé présent deux fois prend le prénom", () => {
    expect(stepLabels([s("Livret A", ["camille"]), s("LDDS", ["camille"]), s("Livret A", ["sam"])], true, names))
      .toEqual(["Livret A de Camille", "LDDS", "Livret A de Sam"]);
  });
  it("un libellé unique, ou hors foyer, reste tel quel", () => {
    expect(stepLabels([s("Livret A", ["camille"]), s("Livret A", ["camille"])], false, names)).toEqual(["Livret A", "Livret A"]);
    expect(stepLabels([s("Appartement", ["camille", "sam"])], true, names)).toEqual(["Appartement"]);
  });
});
