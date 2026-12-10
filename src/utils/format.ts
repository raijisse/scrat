/**
 * Formats d'affichage à la française, en un seul endroit.
 *
 * L'app en avait au moins quatre pour les pourcentages (`toFixed` + « % » collé,
 * point décimal, espace ou pas) et affichait les dates en ISO. Les montants, eux,
 * passent par useMoney / <Money> (mode confidentialité) : pas ici.
 */

/** Espace fine insécable : celle que la typographie française met avant « % »
 *  et entre les milliers. Fixée ici pour ne pas dépendre de la version d'ICU
 *  du navigateur (certaines rendent une espace insécable pleine). */
export const NNBSP = " ";

const fmtCache = new Map<string, Intl.NumberFormat>();
function nf(minDecimals: number, maxDecimals: number): Intl.NumberFormat {
  const key = `${minDecimals}-${maxDecimals}`;
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: minDecimals, maximumFractionDigits: maxDecimals });
    fmtCache.set(key, f);
  }
  return f;
}

/** Ramène à 0 tout ce que l'arrondi affichera comme zéro : sinon « -0,0 % ». */
function unsignedZero(v: number, maxDecimals: number): number {
  return Math.abs(v) < 0.5 / 10 ** maxDecimals ? 0 : v;
}

function format(v: number, minDecimals: number, maxDecimals: number): string {
  return nf(minDecimals, maxDecimals).format(unsignedZero(v, maxDecimals)).replace(/[  ]/g, NNBSP);
}

export interface PctOptions {
  /** Décimales affichées, toujours le même nombre (alignement en colonne). Défaut 1. */
  decimals?: number;
  /** « + » devant une valeur positive. */
  signed?: boolean;
  /** La valeur est un ratio (0.045) et non déjà un pourcentage (4.5). */
  ratio?: boolean;
}

/** 56.6 → « 56,6 % » ; { signed } → « +6,1 % » ; { ratio } : 0.045 → « 4,5 % ». */
export function fmtPct(value: number, { decimals = 1, signed = false, ratio = false }: PctOptions = {}): string {
  const v = unsignedZero(ratio ? value * 100 : value, decimals);
  const body = format(v, decimals, decimals);
  return `${signed && v > 0 ? "+" : ""}${body}${NNBSP}%`;
}

/** Un taux : 0,03 → « 3 % », 0,035 → « 3,5 % », 0,0325 → « 3,25 % » (décimales seulement si besoin). */
export function fmtRate(ratio: number): string {
  return `${format(Math.round(ratio * 1e4) / 100, 0, 2)}${NNBSP}%`;
}

export interface NumberOptions {
  /** Nombre fixe de décimales. */
  decimals?: number;
  /** Au plus N décimales, zéros de fin retirés. Défaut 2. */
  maxDecimals?: number;
}

/** 2.5 → « 2,5 » ; 1234567 → « 1 234 567 » ; { maxDecimals: 5 } pour des parts. */
export function fmtNumber(value: number, { decimals, maxDecimals = 2 }: NumberOptions = {}): string {
  return decimals != null ? format(value, decimals, decimals) : format(value, 0, maxDecimals);
}

export type DateStyle = "court" | "long" | "numerique";

const DATE_OPTIONS: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  court: { day: "numeric", month: "short", year: "numeric" },
  long: { day: "numeric", month: "long", year: "numeric" },
  numerique: { day: "2-digit", month: "2-digit", year: "numeric" },
};

/** Lit « AAAA-MM-JJ » comme un jour LOCAL : new Date("2026-01-01") est minuit
 *  UTC, donc le 31 décembre au soir pour qui est à l'ouest de Greenwich. */
function toDate(input: string | Date): Date | null {
  if (input instanceof Date) return Number.isNaN(input.getTime()) ? null : input;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.trim());
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(input);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** « 15 juin 2026 » (court, défaut), « 15 juin 2026 » / « 3 novembre 2026 »
 *  (long), « 15/06/2026 » (numerique). Une valeur illisible ressort telle quelle. */
export function fmtDate(input: string | Date, style: DateStyle = "court"): string {
  const d = toDate(input);
  if (!d) return typeof input === "string" ? input : "";
  const s = d.toLocaleDateString("fr-FR", DATE_OPTIONS[style]);
  // « 1er octobre » : Intl écrit « 1 octobre ».
  return style !== "numerique" && d.getDate() === 1 ? s.replace(/^1(?=\s)/, "1er") : s;
}

/** Cours d'une ligne : 2 décimales, à l'unité au-delà de 1 000 (bitcoin, or)
 *  où les centimes n'apportent rien et débordaient la colonne. */
export function fmtPrice(value: number): string {
  return fmtNumber(value, { decimals: Math.abs(value) >= 1000 ? 0 : 2 });
}

/** Durée d'un crédit en années : « 25 ans », « 22,5 ans » (jamais arrondie à tort), « 1 an ». */
export function fmtLoanYears(months: number): string {
  const y = Math.round((months / 12) * 100) / 100;
  const n = String(y).replace(".", ",");
  return `${n} ${y <= 1 ? "an" : "ans"}`;
}
