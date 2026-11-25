import type { Account, AccountProjection, Entry, EnvelopeType, Household, MaturityStatus, Portfolio, TaxSaving } from "../types";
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

  // Base imposable : null = versé inconnu.
  const bases = new Map<string, number | null>();
  for (const a of data.accounts) {
    if (!isExitTaxed(a)) continue;
    const line = data.portfolios[a.id]?.total_gain;
    const planGain = () => (versedIncomplete(a, data.entries) ? null : valueOf(a) - versedNet(a, data.entries));
    bases.set(a.id, a.envelope_type === "cto" ? line ?? 0 : PLANS.includes(a.envelope_type) ? planGain() : line ?? planGain());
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

/** Somme des impôts estimés. */
export function totalExitTax(map: Map<string, ExitEstimate>, ids?: Iterable<string>): number {
  const keys = ids ? [...ids] : [...map.keys()];
  return keys.reduce((t, id) => {
    const e = map.get(id);
    return t + (e?.estimated ? e.tax : 0);
  }, 0);
}
