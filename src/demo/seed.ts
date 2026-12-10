import type { DashboardData, Profile } from "../types";
import type { DemoLoan, DemoPlan, DemoProperty, DemoSeed, DemoSubscription } from "./demoInvoke";
import { todayLocalIso } from "../utils/dates";

/** Foyer fictif de la démo publique. Les données (fixtures/*.json) sont des
 *  réponses get_all_data du vrai serveur, calculées sur un foyer généré : les
 *  cours y sont figés, la démo n'appelle aucun service extérieur. */
export const DEMO_PROFILES: Profile[] = [
  { id: "camille", name: "Camille", color: "#8b5cf6" },
  { id: "sam", name: "Sam", color: "#06b6d4" },
];

/** L'appartement commun des fixtures. */
export const DEMO_APARTMENT = "f838201f-5db6-5e16-a89e-a50bfc01f9c7";

/** Le prêt fictif de l'appartement, posé au démarrage chez Camille et Sam :
 *  ses paramètres retrouvent à quelques centaines d'euros les CRD des relevés
 *  des fixtures ; l'assurance de la banque est remplacée en 2025 par une
 *  délégation au taux sur le restant dû (loi Lemoine). */
export const DEMO_LOANS: DemoLoan[] = [
  {
    id: "demo-pret-appartement",
    loan: {
      label: "Prêt immobilier",
      kind: "amortissable",
      principal: 244_000,
      annual_rate: 0.015,
      duration_months: 300,
      start_date: "2021-05-20",
      first_payment_date: "2021-06-05",
      deferral_months: 0,
      deferral_kind: "partiel",
    },
    targets: [
      { profile_id: "camille", property_id: DEMO_APARTMENT },
      { profile_id: "sam", property_id: DEMO_APARTMENT },
    ],
    insurance: [
      { id: "demo-assurance-banque", start_date: "2021-05-20", label: "Contrat groupe de la banque", mode: "fixed", monthly: 69.13 },
      { id: "demo-assurance-delegation", start_date: "2025-03-05", label: "Délégation d'assurance", mode: "rate_on_crd", annual_rate: 0.001 },
    ],
  },
];

/** Versements programmés de Camille, une échéance due chacun à l'ouverture :
 *  un achat mensuel de CW8 sur le PEA (courtier sans préréglage : frais saisis)
 *  et un versement mensuel sur l'assurance-vie Linxea. */
export const DEMO_PLANS: DemoPlan[] = [
  {
    profile_id: "camille",
    id: "demo-dca-cw8",
    fields: {
      account_id: "pea", kind: "buy", amount: 750, day_of_month: 5, position_id: "a0078465-cd06-5fd3-bcba-9e9c5e6c3fcd",
      fees: { fixed: 1.9, pct: 0, min: 0 }, label: "DCA World",
    },
  },
  {
    profile_id: "camille",
    id: "demo-versement-av",
    fields: { account_id: "av", kind: "deposit", amount: 150, day_of_month: 10, fees: { preset: "linxea-spirit-2", fixed: 0, pct: 0, min: 0 } },
  },
];

/** Un bien SANS prêt relevé chaque mois le 28, au lendemain de l'échéance : le
 *  CRD ne baisse qu'à l'échéance (incident du 12/11/2026). Faire le point le
 *  propose avec son dernier CRD tel quel, et le lien pour ajouter le prêt.
 *  Loué, acheté en 2018 : sa plus-value compte dans le net de sortie. */
export const DEMO_PROPERTIES: DemoProperty[] = [
  {
    id: "demo-studio-annecy",
    label: "Studio Annecy",
    purchase_price: 140_000,
    share: 1,
    purchase_date: "2018-03-01",
    usage: "locatif",
    owners: ["camille"],
    statements: [
      { date: "2026-05-28", estimated_value: 186_000, crd: 121_846.12 },
      { date: "2026-06-28", estimated_value: 186_000, crd: 121_230.58 },
      { date: "2026-07-28", estimated_value: 186_000, crd: 120_614.42 },
      { date: "2026-08-28", estimated_value: 186_000, crd: 119_997.64 },
      { date: "2026-09-28", estimated_value: 186_000, crd: 119_380.24 },
      { date: "2026-10-28", estimated_value: 187_000, crd: 118_762.22 },
    ],
  },
];

/** L'acompte LVMH de décembre 2026 sur le CTO de Sam (5,50 € brut × 3 parts) :
 *  il tombe après le dernier relevé du compte ; faire le point le reconnaît,
 *  net du PFU, au lieu de le compter comme un versement (S4). */
export const DEMO_DIVIDENDS: DemoSeed["dividends"] = [
  { profile_id: "sam", account_id: "cto", ticker: "MC.PA", date: "2026-12-02", amount: 16.5 },
];

/** Abonnements de consommation du foyer : chacun dans le profil qui l'a saisi ;
 *  ceux du compte joint (box, assurance habitation, Netflix) sont « partagés ».
 *  Deux abonnements musicaux, un par personne : le doublon se voit. */
export const DEMO_SUBSCRIPTIONS: DemoSubscription[] = [
  { profile_id: "camille", id: "demo-abo-box", fields: { label: "Box fibre", amount: 39.99, every_months: 1, debit_date: "2026-11-05", shared: true } },
  { profile_id: "camille", id: "demo-abo-mrh", fields: { label: "Assurance habitation", amount: 21.4, every_months: 1, debit_date: "2026-11-10", shared: true } },
  { profile_id: "camille", id: "demo-abo-netflix", fields: { label: "Netflix", amount: 13.49, every_months: 1, debit_date: "2026-11-17", shared: true } },
  { profile_id: "camille", id: "demo-abo-mobile-c", fields: { label: "Forfait mobile", amount: 12.99, every_months: 1, debit_date: "2026-11-08", shared: false } },
  { profile_id: "camille", id: "demo-abo-spotify", fields: { label: "Spotify Famille", amount: 17.99, every_months: 1, debit_date: "2026-11-21", shared: false } },
  { profile_id: "camille", id: "demo-abo-sport", fields: { label: "Salle de sport", amount: 29.9, every_months: 1, debit_date: "2026-11-01", shared: false } },
  { profile_id: "sam", id: "demo-abo-mobile-s", fields: { label: "Forfait mobile", amount: 9.99, every_months: 1, debit_date: "2026-11-12", shared: false } },
  { profile_id: "sam", id: "demo-abo-deezer", fields: { label: "Deezer", amount: 11.99, every_months: 1, debit_date: "2026-11-03", shared: false } },
  { profile_id: "sam", id: "demo-abo-auto", fields: { label: "Assurance auto", amount: 186, every_months: 3, debit_date: "2026-10-15", shared: false } },
  { profile_id: "sam", id: "demo-abo-prime", fields: { label: "Amazon Prime", amount: 69.9, every_months: 12, debit_date: "2026-12-14", shared: false } },
  { profile_id: "sam", id: "demo-abo-antivirus", fields: { label: "Antivirus", amount: 49.99, every_months: 12, debit_date: "2027-03-03", shared: false } },
];

/** Bien de camille (appartement de Lyon, dans sa fixture) que revend la maison de la démo. */
const DEMO_SALE_PROPERTY_ID = "f838201f-5db6-5e16-a89e-a50bfc01f9c7";

/** « AAAA-MM » décalé de `n` mois. */
function monthsAfter(ym: string, n: number): string {
  const i = +ym.slice(0, 4) * 12 + (+ym.slice(5, 7) - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** Projets de la démo, datés depuis le jour de la démo : une montre (datée),
 *  la maison de camille (bien épinglé, crédit + revente), l'objectif patrimoine
 *  de sam (épinglé),
 *  un voyage (sans date), une cuisine commune. Les parts restent dans ce que
 *  les livrets portent au-delà de la réserve : rien ne manque. Mois de départ
 *  des parts = dernier relevé des livrets des fixtures (octobre 2026). */
export function demoProjects(today: string): Pick<DemoSeed, "projects" | "project_parts" | "reserves" | "pins"> {
  const cur = today.slice(0, 7);
  const base = "2026-10";
  return {
    projects: [
      { profile_id: "camille", id: "demo-projet-montre", fields: { label: "Montre", amount: 5_000, kind: "other" as const, notary_rate: null, loan: null, sale: null, month: monthsAfter(cur, 24), shared: false, keeps_value: false } },
      { profile_id: "camille", id: "demo-projet-voyage", fields: { label: "Voyage", amount: 3_000, kind: "other" as const, notary_rate: null, loan: null, sale: null, month: null, shared: false, keeps_value: false } },
      { profile_id: "camille", id: "demo-projet-cuisine", fields: { label: "Cuisine", amount: 12_000, kind: "other" as const, notary_rate: null, loan: null, sale: null, month: monthsAfter(cur, 18), shared: true, keeps_value: true } },
      { profile_id: "camille", id: "demo-projet-maison", fields: { label: "Maison", amount: null, kind: "property" as const, notary_rate: 0.075, loan: { rate: 0.04, months: 300, payment: 2_000, principal: null }, sale: { profile_id: "camille", property_id: DEMO_SALE_PROPERTY_ID }, month: monthsAfter(cur, 30), shared: false, keeps_value: true } },
      { profile_id: "sam", id: "objectif-patrimoine", fields: { label: "Objectif patrimoine", amount: 200_000, kind: "net_worth" as const, notary_rate: null, loan: null, sale: null, month: "2033-12", shared: false, keeps_value: true } },
    ],
    pins: {
      camille: { project_profile_id: null, project_id: "demo-projet-maison" },
      sam: { project_profile_id: null, project_id: "objectif-patrimoine" },
    },
    project_parts: [
      { profile_id: "camille", project_profile_id: "camille", project_id: "demo-projet-montre", account_id: "livret-a", base_amount: 1_000, base_month: base, monthly: 150 },
      { profile_id: "camille", project_profile_id: "camille", project_id: "demo-projet-voyage", account_id: "ldds", base_amount: 1_500, base_month: base, monthly: 100 },
      { profile_id: "camille", project_profile_id: "camille", project_id: "demo-projet-cuisine", account_id: "livret-a", base_amount: 2_000, base_month: base, monthly: 200 },
      { profile_id: "sam", project_profile_id: "camille", project_id: "demo-projet-cuisine", account_id: "livret-a", base_amount: 1_500, base_month: base, monthly: 200 },
    ],
    reserves: { camille: 15_000, sam: 8_000 },
  };
}

/** Marchés de la démo : camille suit 4 titres, sam 2 ; une alerte atteinte
 *  (TotalEnergies sous 55 €), une autre pas encore (Air Liquide, détenu). */
export function demoMarket(today: string): Pick<DemoSeed, "watchlist" | "price_alerts"> {
  const w = (profile_id: string, ticker: string, label: string, added_at: string) => ({ profile_id, ticker, label, added_at, modified_at: `${today}T00:00:00Z` });
  const a = (profile_id: string, ticker: string, direction: "below" | "above", price: number) => ({ profile_id, ticker, direction, price, modified_at: `${today}T00:00:00Z` });
  return {
    watchlist: [
      w("camille", "SU.PA", "Schneider Electric", "2026-09-14"),
      w("camille", "TTE.PA", "TotalEnergies", "2026-10-05"),
      w("camille", "ESE.PA", "BNP Paribas Easy S&P 500", "2026-11-09"),
      w("camille", "ASML.AS", "ASML Holding", "2026-08-17"),
      w("sam", "SU.PA", "Schneider Electric", "2026-10-20"),
      w("sam", "AIR.PA", "Airbus", "2026-07-01"),
    ],
    price_alerts: [a("camille", "TTE.PA", "below", 55), a("camille", "AI.PA", "below", 185), a("sam", "SU.PA", "above", 260)],
  };
}

/** Charge les données à part du bundle principal (un chunk par profil). */
export async function loadDemoSeed(): Promise<DemoSeed> {
  const [camille, sam] = await Promise.all([
    import("./fixtures/camille.json"),
    import("./fixtures/sam.json"),
  ]);
  return {
    profiles: DEMO_PROFILES,
    data: {
      camille: camille.default as unknown as DashboardData,
      sam: sam.default as unknown as DashboardData,
    },
    loans: DEMO_LOANS,
    plans: DEMO_PLANS,
    properties: DEMO_PROPERTIES,
    dividends: DEMO_DIVIDENDS,
    subscriptions: DEMO_SUBSCRIPTIONS,
    ...demoProjects(todayLocalIso()),
    ...demoMarket(todayLocalIso()),
  };
}
