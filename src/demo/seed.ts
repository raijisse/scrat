import type { DashboardData, Profile } from "../types";
import type { DemoLoan, DemoPlan, DemoProperty, DemoSeed } from "./demoInvoke";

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
  };
}
