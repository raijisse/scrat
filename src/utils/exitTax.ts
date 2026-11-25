import type { Account, AccountProjection, Entry, EnvelopeType, Household, MaturityStatus, Portfolio, Property, TaxSaving } from "../types";
import { lastCash } from "./cash";
import { versedIncomplete, versedNet } from "./accountRows";
import { fmtPct } from "./format";
import { isSeparate, unitOf } from "./foyerFiscal";

/**
 * Impôt si tout était retiré aujourd'hui, compte par compte. Miroir de
 * src-tauri/src/exit_tax.rs (taux sourcés et datés là-bas), qui donne le total
 * net_worth.latent_exit_tax : mêmes règles, mêmes bases.
 *
 * Décomposable par profil (abattement AV, seuil de primes, TMI) : en vue foyer,
 * le total est la somme des profils, comme côté serveur.
 */

/** Taux 2026 (LFSS 2026 : PS 18,6 %, PFU 31,4 %). */
export const IR_FLAT_RATE = 0.128;
export const SOCIAL_RATE = 0.186;
export const PFU_RATE = 0.314;
/** Assurance-vie : exclue de la hausse de CSG. */
export const AV_SOCIAL_RATE = 0.172;
export const AV_IR_RATE = 0.128;
export const AV_MATURE_IR_RATE = 0.075;
export const AV_PRIMES_THRESHOLD = 150_000;
/** Par profil : 4 600 € seul, la moitié des 9 200 € d'un couple. */
export const AV_ALLOWANCE = 4_600;
/** Couple soumis à imposition commune : un seul abattement de foyer, tous contrats confondus. */
export const AV_ALLOWANCE_COUPLE = 9_200;

/** L'abattement AV qu'on annonce à un titulaire : celui de son foyer fiscal.
 *  Un couple marié ou pacsé est imposé en commun ; « en couple », chacun a le
 *  sien (src-tauri/src/foyer_fiscal.rs). */
export function avAllowanceOf(households: Pick<Household, "declarants" | "status">[] | undefined, profileId: string | undefined): number {
  const couple = !!profileId && (households ?? []).some(
    (h) => h.declarants.length >= 2 && !isSeparate(h) && h.declarants.some((d) => d.profile_id === profileId),
  );
  return couple ? AV_ALLOWANCE_COUPLE : AV_ALLOWANCE;
}

/**
 * pfu : CTO, PEA de moins de 5 ans, crypto (31,4 %) ; ps : PEA de plus de
 * 5 ans (18,6 %) ; av / av8 : assurance-vie avant / après 8 ans ; per : sortie
 * en capital ; pee : prélèvements sociaux seuls.
 */
export type ExitRegime = "pfu" | "ps" | "av" | "av8" | "per" | "pee";

export type ExitEstimate =
  | {
      estimated: true;
      regime: ExitRegime;
      crypto: boolean;
      /** Gain imposable (négatif possible ; l'impôt reste ≥ 0). */
      gain: number;
      tax: number;
      /** PER : TMI appliquée aux versements déduits. */
      tmi?: number;
    }
  /** versed : versé inconnu ; tmi : PER déduit sans revenus du foyer. */
  | { estimated: false; reason: "versed" | "tmi" };

export type ExitData = {
  accounts: Account[];
  entries: Entry[];
  portfolios: Record<string, Portfolio>;
  projection: { per_account: AccountProjection[] } | null;
  maturities: MaturityStatus[];
  households: Household[];
  tax_savings: TaxSaving[];
};

const PLANS: readonly EnvelopeType[] = ["pea", "pea_pme", "assurance_vie", "per", "pee"];
const WRAPPERS: readonly EnvelopeType[] = [...PLANS, "cto"];

/** Compte crypto hors enveloppe : dans un CTO, un PEA ou une AV, c'est l'enveloppe qui compte. */
export function isCryptoAccount(a: Pick<Account, "envelope_type" | "asset_class">): boolean {
  return a.asset_class === "crypto" && !WRAPPERS.includes(a.envelope_type);
}

/** Le compte relève de l'estimation (même périmètre que le serveur). */
export function isExitTaxed(a: Pick<Account, "envelope_type" | "asset_class">): boolean {
  return WRAPPERS.includes(a.envelope_type) || isCryptoAccount(a);
}

/**
 * Versé inconnu : compte d'une enveloppe fiscale (PEA, PEA-PME, AV, PER, PEE,
 * CTO, crypto), de valeur > 0, sans aucun versé enregistré — ni total versé
 * déclaré, ni solde d'ouverture, ni versement —, ou dont le premier relevé
 * reprend un solde d'ailleurs (versedIncomplete). « Valeur − versé » serait
 * faux : l'impôt latent et la valeur nette de sortie s'affichent « — », jamais
 * 0 €. Règle partagée avec l'alerte « À compléter » ; miroir serveur :
 * exit_tax.rs::versed_unknown. `value` : valeur actuelle (cash + lignes).
 */
export function versedUnknown(
  account: Pick<Account, "id" | "envelope_type" | "asset_class" | "initial_balance" | "total_deposits">,
  entries: Pick<Entry, "account_id" | "date" | "contribution" | "balance">[],
  value: number,
): boolean {
  if (!isExitTaxed(account) || !(value > 0.5)) return false;
  if (account.total_deposits != null || account.initial_balance !== 0) return false;
  const own = entries.filter((e) => e.account_id === account.id);
  return !own.some((e) => e.contribution !== 0) || versedIncomplete(account, own as Entry[]);
}

/** Un des comptes affichés a un versé inconnu : les totaux d'impôt latent et
 *  de valeur nette de sortie se disent « — ». */
export function anyVersedUnknown(
  accounts: Pick<Account, "id" | "envelope_type" | "asset_class" | "initial_balance" | "total_deposits">[],
  entries: Pick<Entry, "account_id" | "date" | "contribution" | "balance">[],
  perAccount: Pick<AccountProjection, "account_id" | "current_balance">[],
): boolean {
  return accounts.some((a) => versedUnknown(a, entries, perAccount.find((p) => p.account_id === a.id)?.current_balance ?? a.initial_balance));
}

/** TMI du foyer fiscal du titulaire, null si ses revenus ne sont pas renseignés. */
function tmiOf(owner: string, data: Pick<ExitData, "households" | "tax_savings">): number | null {
  const unit = owner === "" ? data.households[0] ?? null : unitOf(data.households, owner);
  // Titulaire inconnu d'un couple en couple : aucun foyer fiscal à lui attribuer.
  const id = unit && (owner !== "" || !isSeparate(unit) ? unit.id : null);
  const s = id != null ? data.tax_savings.find((x) => x.household_id === id) : undefined;
  return s?.complete ? s.marginal_rate : null;
}


/** IR d'un rachat d'AV de plus de 8 ans ; l'abattement s'impute d'abord sur la part à 7,5 %. */
function avMatureIr(gain: number, allowance: number, lowShare: number): number {
  const low = gain * lowShare;
  const high = gain - low;
  const onLow = Math.min(allowance, low);
  const onHigh = Math.min(allowance - onLow, high);
  return (low - onLow) * AV_MATURE_IR_RATE + (high - onHigh) * AV_IR_RATE;
}

/**
 * Estimation par compte concerné (CTO, PEA, AV, PER, PEE, crypto) ; livrets, PEL
 * et autres comptes sont absents. `ownerOf` : titulaire d'un compte (id de profil).
 */
export function exitTaxes(data: ExitData, ownerOf: (accountId: string) => string): Map<string, ExitEstimate> {
  const perAccount = data.projection?.per_account ?? [];
  const valueOf = (a: Account) =>
    perAccount.find((p) => p.account_id === a.id)?.current_balance ??
    lastCash(a.id, data.entries, data.accounts) + (data.portfolios[a.id]?.total_value ?? 0);
  const matured = new Set(data.maturities.filter((m) => m.matured).map((m) => m.account_id));

  // Base imposable : null = versé inconnu. CTO et crypto : plus-value des
  // lignes ; sans ligne, valeur − versé, comme un plan.
  const bases = new Map<string, number | null>();
  for (const a of data.accounts) {
    if (!isExitTaxed(a)) continue;
    const line = data.portfolios[a.id]?.total_gain;
    const planGain = () => {
      const value = valueOf(a);
      return versedUnknown(a, data.entries, value) ? null : value - versedNet(a, data.entries);
    };
    bases.set(a.id, PLANS.includes(a.envelope_type) ? planGain() : line ?? planGain());
  }

  // Assurance-vie, par titulaire : primes (seuil de 150 000 €) et gains des contrats de plus de 8 ans.
  const av = new Map<string, { primes: number; matureGain: number }>();
  for (const a of data.accounts) {
    if (a.envelope_type !== "assurance_vie") continue;
    const o = av.get(ownerOf(a.id)) ?? { primes: 0, matureGain: 0 };
    o.primes += Math.max(0, versedNet(a, data.entries));
    if (matured.has(a.id)) o.matureGain += Math.max(0, bases.get(a.id) ?? 0);
    av.set(ownerOf(a.id), o);
  }

  const out = new Map<string, ExitEstimate>();
  for (const a of data.accounts) {
    if (!bases.has(a.id)) continue;
    const base = bases.get(a.id);
    if (base == null) {
      out.set(a.id, { estimated: false, reason: "versed" });
      continue;
    }
    const gain = Math.max(0, base);
    const crypto = isCryptoAccount(a);
    const done = (regime: ExitRegime, tax: number, tmi?: number) =>
      out.set(a.id, { estimated: true, regime, crypto, gain: base, tax, ...(tmi != null && { tmi }) });
    switch (a.envelope_type) {
      case "cto":
        done("pfu", gain * PFU_RATE);
        break;
      case "pea":
      case "pea_pme":
        if (matured.has(a.id)) done("ps", gain * SOCIAL_RATE);
        else done("pfu", gain * PFU_RATE);
        break;
      case "assurance_vie": {
        if (!matured.has(a.id)) {
          done("av", gain * (AV_IR_RATE + AV_SOCIAL_RATE));
          break;
        }
        const o = av.get(ownerOf(a.id))!;
        const allowance = o.matureGain > 0 ? (AV_ALLOWANCE * gain) / o.matureGain : 0;
        const lowShare = o.primes > AV_PRIMES_THRESHOLD ? AV_PRIMES_THRESHOLD / o.primes : 1;
        done("av8", avMatureIr(gain, allowance, lowShare) + gain * AV_SOCIAL_RATE);
        break;
      }
      case "per": {
        // Versements réputés déduits : tout le versé sauf ceux saisis non déductibles.
        const paid = versedNet(a, data.entries);
        const nonDeductible = data.entries.reduce(
          (t, e) => (e.account_id === a.id && e.contribution > 0 && !e.deductible ? t + e.contribution : t),
          0,
        );
        const value = paid + base;
        const deducted = paid > 0 ? Math.max(0, paid - nonDeductible) * Math.min(1, Math.max(0, value / paid)) : 0;
        if (deducted > 0) {
          const tmi = tmiOf(ownerOf(a.id), data);
          if (tmi == null) out.set(a.id, { estimated: false, reason: "tmi" });
          else done("per", deducted * tmi + gain * PFU_RATE, tmi);
        } else done("per", gain * PFU_RATE);
        break;
      }
      case "pee":
        done("pee", gain * SOCIAL_RATE);
        break;
      default:
        done("pfu", gain * PFU_RATE); // crypto
    }
  }
  return out;
}

// ─── Textes ──────────────────────────────────────────────────────────────────

const pct = (rate: number, decimals = 1) => fmtPct(rate * 100, { decimals });
const PFU = pct(PFU_RATE);
const PS = pct(SOCIAL_RATE);
const AV_PS = pct(AV_SOCIAL_RATE);

export interface ExitTexts {
  /** Colonne « Régime » : « PFU · 31,4 % ». */
  regime: string;
  /** Sous-titre de l'indicateur : « flat tax 31,4 % ». */
  rule: string;
  /** Le calcul, derrière l'icône d'info. */
  why: string;
}

/** Ce qu'on dit d'une estimation. `type` : enveloppe du compte (PEA ou CTO au PFU). */
export function exitTexts(e: Extract<ExitEstimate, { estimated: true }>, type: EnvelopeType): ExitTexts {
  switch (e.regime) {
    case "pfu":
      return {
        regime: `Flat tax · ${PFU}`,
        rule: `flat tax ${PFU}`,
        why: e.crypto
          ? "Flat tax sur la plus-value. Exonérée si le foyer ne vend pas plus de 305\u00a0€ dans l'année."
          : type === "cto"
            ? "Flat tax sur la plus-value latente des lignes."
            : "Plan de moins de 5 ans : un retrait le clôture, flat tax sur les gains.",
      };
    case "ps":
      return { regime: `PS · ${PS}`, rule: `${PS} sur les gains`, why: "Plan de plus de 5 ans : prélèvements sociaux seuls sur les gains." };
    case "pee":
      return { regime: `PS · ${PS}`, rule: `${PS} sur les gains`, why: "Gains exonérés d'impôt : prélèvements sociaux seuls." };
    case "av":
      return {
        regime: `AV · ${pct(AV_IR_RATE + AV_SOCIAL_RATE, 0)}`,
        rule: `${pct(AV_IR_RATE + AV_SOCIAL_RATE, 0)} sur les gains`,
        why: `Contrat de moins de 8 ans : ${pct(AV_IR_RATE)} d'impôt et ${AV_PS} de prélèvements sociaux sur les gains.`,
      };
    case "av8":
      return {
        regime: `AV 8 ans · ${pct(e.gain > 0 ? e.tax / e.gain : 0)}`,
        rule: `abattement, ${pct(AV_MATURE_IR_RATE)} + PS ${AV_PS}`,
        why: `Plus de 8 ans : 4\u00a0600\u00a0€ de gains sans impôt (9\u00a0200\u00a0€ mariés ou pacsés, à moitié chacun), puis ${pct(AV_MATURE_IR_RATE)} (${pct(AV_IR_RATE)} au-delà de 150\u00a0000\u00a0€ versés). ${AV_PS} de prélèvements sociaux sur tout le gain.`,
      };
    case "per":
      return e.tmi != null
        ? {
            regime: `TMI ${pct(e.tmi, 0)} + flat tax`,
            rule: `${pct(e.tmi, 0)} sur les versements · ${PFU} sur les gains`,
            why: `Sortie en capital : versements déduits imposés à la TMI du foyer, gains à la flat tax ${PFU}.`,
          }
        : { regime: `Flat tax · ${PFU}`, rule: `flat tax ${PFU}`, why: "Versements non déduits : seuls les gains sont imposés." };
  }
}

// ─── Plus-value immobilière ──────────────────────────────────────────────────
// Miroir de exit_tax.rs::property_gain_tax (règles et sources là-bas) :
// résidence secondaire ou locatif vendu aujourd'hui ; résidence principale exonérée.

export const PROPERTY_IR_RATE = 0.19;
/** Plus-values immobilières : hors hausse de CSG 2026. */
export const PROPERTY_SOCIAL_RATE = 0.172;
export const PROPERTY_ACQUISITION_FLAT = 0.075;
export const PROPERTY_WORKS_FLAT = 0.15;

/** Années pleines de détention (AAAA-MM-JJ). */
export function holdingYears(purchase: string, sale: string): number {
  if (sale <= purchase) return 0;
  const years = +sale.slice(0, 4) - +purchase.slice(0, 4);
  return Math.max(0, sale.slice(5) < purchase.slice(5) ? years - 1 : years);
}

export function propertyIrAllowance(years: number): number {
  return years <= 5 ? 0 : years <= 21 ? (years - 5) * 0.06 : 1;
}

export function propertySocialAllowance(years: number): number {
  if (years <= 5) return 0;
  if (years <= 21) return (years - 5) * 0.0165;
  if (years <= 29) return 16 * 0.0165 + 0.016 + (years - 22) * 0.09;
  return 1;
}

/** Surtaxe des plus-values élevées, sur la plus-value imposable à l'IR d'un cédant. */
export function highGainSurtax(pv: number): number {
  const smooth = (rate: number, top: number, k: number) => rate * pv - (top - pv) * k;
  if (pv <= 50_000) return 0;
  if (pv <= 60_000) return smooth(0.02, 60_000, 1 / 20);
  if (pv <= 100_000) return 0.02 * pv;
  if (pv <= 110_000) return smooth(0.03, 110_000, 1 / 10);
  if (pv <= 150_000) return 0.03 * pv;
  if (pv <= 160_000) return smooth(0.04, 160_000, 0.15);
  if (pv <= 200_000) return 0.04 * pv;
  if (pv <= 210_000) return smooth(0.05, 210_000, 0.2);
  if (pv <= 250_000) return 0.05 * pv;
  if (pv <= 260_000) return smooth(0.06, 260_000, 0.25);
  return 0.06 * pv;
}

/** Ajoute `months` mois à une date AAAA-MM-JJ (fin de mois bornée). */
function plusMonths(iso: string, months: number): string {
  const y = +iso.slice(0, 4);
  const m = +iso.slice(5, 7) - 1 + months;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  const dd = Math.min(+iso.slice(8, 10), last);
  return `${yy}-${String(mm + 1).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

/** Plus-value de la quote-part `share` d'un bien vendu `today` : gain brut et impôt. */
export function propertyGainTax(purchasePrice: number, purchaseDate: string, value: number, share: number, today: string): { gain: number; tax: number; years: number } {
  const years = holdingYears(purchaseDate, today);
  const works = today > plusMonths(purchaseDate, 60) ? PROPERTY_WORKS_FLAT : 0;
  const gain = share * (value - purchasePrice * (1 + PROPERTY_ACQUISITION_FLAT + works));
  if (gain <= 0) return { gain, tax: 0, years };
  const ir = gain * (1 - propertyIrAllowance(years));
  const ps = gain * (1 - propertySocialAllowance(years));
  return { gain, tax: ir * PROPERTY_IR_RATE + highGainSurtax(ir) + ps * PROPERTY_SOCIAL_RATE, years };
}

/** Impôt de plus-value d'une copie de bien (sa quote-part) ; null : résidence
 *  principale (exonérée), usage ou date d'achat inconnus. */
export function propertyExitTax(
  p: Pick<Property, "purchase_price" | "purchase_date" | "usage" | "share">,
  value: number,
  today: string,
): { gain: number; tax: number; years: number } | null {
  if ((p.usage !== "secondaire" && p.usage !== "locatif") || !p.purchase_date) return null;
  return propertyGainTax(p.purchase_price, p.purchase_date, value, p.share, today);
}

/** Un compte au versé inconnu parmi ces estimations. */
export function hasVersedUnknown(map: Map<string, ExitEstimate>, ids?: Iterable<string>): boolean {
  const keys = ids ? [...ids] : [...map.keys()];
  return keys.some((id) => {
    const e = map.get(id);
    return !!e && !e.estimated && e.reason === "versed";
  });
}

/** Somme des impôts estimés. */
export function totalExitTax(map: Map<string, ExitEstimate>, ids?: Iterable<string>): number {
  const keys = ids ? [...ids] : [...map.keys()];
  return keys.reduce((t, id) => {
    const e = map.get(id);
    return t + (e?.estimated ? e.tax : 0);
  }, 0);
}
