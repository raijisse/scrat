import type { Subscription, SubscriptionFields } from "../types";
import { invoke } from "../invoke-adapter";
import { localId, round2, type WriteTarget } from "./operations";

/**
 * Abonnements de consommation (format 8), côté front : leur coût, leurs
 * prélèvements d'un mois, la répartition par payeur et la saisie en une
 * phrase. Rien n'est stocké d'autre que l'abonnement : tout se recalcule.
 */

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const parts = (date: string) => [+date.slice(0, 4), +date.slice(5, 7), +date.slice(8, 10)] as const;

/** Coût sur douze mois. */
export const yearlyCost = (s: Subscription) => round2((s.amount * 12) / s.every_months);

export function totals(subs: Subscription[]): { yearly: number; monthly: number } {
  const yearly = round2(subs.reduce((t, s) => t + yearlyCost(s), 0));
  return { yearly, monthly: round2(yearly / 12) };
}

/** Jour du prélèvement en `y`-`m` (ramené au dernier jour d'un mois court), ou null hors de son rythme. */
export function debitDate(s: Subscription, y: number, m: number): string | null {
  const [ay, am, ad] = parts(s.debit_date);
  const gap = y * 12 + m - (ay * 12 + am);
  if (((gap % s.every_months) + s.every_months) % s.every_months !== 0) return null;
  return iso(y, m, Math.min(ad, daysIn(y, m)));
}

export interface Debit {
  sub: Subscription;
  date: string;
}

/** Les prélèvements d'un mois, par date puis par nom. */
export function debitsOfMonth(subs: Subscription[], y: number, m: number): Debit[] {
  return subs
    .flatMap((sub) => {
      const date = debitDate(sub, y, m);
      return date ? [{ sub, date }] : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.sub.label.localeCompare(b.sub.label, "fr"));
}

export interface MonthTotal {
  year: number;
  month: number;
  total: number;
}

/** Le total prélevé de chaque mois, sur `n` mois à partir de `y`-`m`. */
export function monthStrip(subs: Subscription[], y: number, m: number, n = 12): MonthTotal[] {
  return Array.from({ length: n }, (_, i) => {
    const k = y * 12 + (m - 1) + i;
    const [year, month] = [Math.floor(k / 12), (k % 12) + 1];
    return { year, month, total: round2(debitsOfMonth(subs, year, month).reduce((t, d) => t + d.sub.amount, 0)) };
  });
}

/** Le prochain prélèvement, aujourd'hui compris. */
export function nextDebit(s: Subscription, today: string): string {
  const [y, m] = parts(today);
  for (let i = 0; i <= 12; i++) {
    const k = y * 12 + (m - 1) + i;
    const date = debitDate(s, Math.floor(k / 12), (k % 12) + 1);
    if (date && date >= today) return date;
  }
  return s.debit_date;
}

/** « shared », ou le profil qui porte l'abonnement (en foyer, le préfixe de l'id). */
export function payerOf(s: Subscription, profileId: string): string {
  if (s.shared) return "shared";
  const i = s.id.indexOf(":");
  return i > 0 ? s.id.slice(0, i) : profileId;
}

/** Le coût annuel de chaque payeur, dans l'ordre où ils apparaissent, le commun à la fin. */
export function byPayer(subs: Subscription[], profileId: string): { key: string; yearly: number }[] {
  const sums = new Map<string, number>();
  for (const s of subs) {
    const key = payerOf(s, profileId);
    if (key !== "shared") sums.set(key, (sums.get(key) ?? 0) + yearlyCost(s));
  }
  const shared = subs.filter((s) => s.shared).reduce((t, s) => t + yearlyCost(s), 0);
  if (subs.some((s) => s.shared)) sums.set("shared", shared);
  return [...sums].map(([key, yearly]) => ({ key, yearly: round2(yearly) }));
}

/** La date d'un prélèvement saisi par son jour (et son mois s'il n'est pas
 *  mensuel) : la prochaine, aujourd'hui compris. Un mensuel part d'un mois qui
 *  a ce jour (le 31 reste le 31) ; un jour trop grand pour le mois est ramené. */
export function debitDateFor(day: number, month: number | null, every: number, today: string): string {
  const [y, m] = parts(today);
  if (every !== 1 && month != null) {
    for (const year of [y, y + 1]) {
      const date = iso(year, month, Math.min(day, daysIn(year, month)));
      if (date >= today) return date;
    }
  }
  for (let i = 0; i < 24; i++) {
    const k = y * 12 + (m - 1) + i;
    const [year, mo] = [Math.floor(k / 12), (k % 12) + 1];
    if (every === 1 && day > daysIn(year, mo)) continue;
    const date = iso(year, mo, Math.min(day, daysIn(year, mo)));
    if (date >= today) return date;
  }
  return today;
}

// ─── Saisie en une phrase ────────────────────────────────────────────────────

export interface ParsedSentence {
  label?: string;
  amount?: number;
  every_months?: number;
  day?: number;
  month?: number;
  shared?: boolean;
}

const MONTHS: [RegExp, number][] = [
  [/^janv?/, 1], [/^f[ée]v/, 2], [/^mars?/, 3], [/^avr/, 4], [/^mai/, 5], [/^juin/, 6],
  [/^juil/, 7], [/^ao[uû]/, 8], [/^sept?/, 9], [/^oct/, 10], [/^nov/, 11], [/^d[ée]c/, 12],
];
const MONTH_WORD = "janv(?:ier)?|f[ée]vr?(?:ier)?|mars|avr(?:il)?|mai|juin|juil(?:let)?|ao[uû]t?|sept?(?:embre)?|oct(?:obre)?|nov(?:embre)?|d[ée]c(?:embre)?";

const CADENCE_WORDS: [RegExp, number][] = [
  [/\b(?:par|chaque|\/)\s*an(?:n[ée]e)?\b|\bannuel(?:le)?\b|\/\s*an\b/i, 12],
  [/\b(?:par|chaque)\s+semestre\b|\bsemestriel(?:le)?\b/i, 6],
  [/\b(?:par|chaque)\s+trimestre\b|\btrimestriel(?:le)?\b/i, 3],
  [/\b(?:par|chaque)\s+mois\b|\bmensuel(?:le)?\b|\/\s*mois\b/i, 1],
];

/** « Netflix 13,49 le 17 », « Amazon Prime 69,90 par an le 14 déc », « box 39,99 commun le 5 » :
 *  seul ce qui est reconnu est rendu ; le reste du texte est le nom. */
export function parseSentence(text: string): ParsedSentence {
  let rest = ` ${text} `;
  const out: ParsedSentence = {};

  const dayRe = new RegExp(`\\ble\\s+(\\d{1,2})(?:er)?(?:\\s+(${MONTH_WORD})\\.?|\\s*\\/\\s*(\\d{1,2}))?(?=\\s|$)`, "i");
  const d = dayRe.exec(rest);
  if (d && +d[1] >= 1 && +d[1] <= 31) {
    out.day = +d[1];
    const word = d[2]?.toLowerCase();
    const month = word ? MONTHS.find(([re]) => re.test(word))?.[1] : d[3] ? +d[3] : undefined;
    if (month && month >= 1 && month <= 12) out.month = month;
    rest = rest.replace(d[0], " ");
  }

  for (const [re, every] of CADENCE_WORDS) {
    if (re.test(rest)) {
      out.every_months = every;
      rest = rest.replace(re, " ");
      break;
    }
  }

  const shared = /\b(?:commun|joint|à deux)\b/i;
  if (shared.test(rest)) {
    out.shared = true;
    rest = rest.replace(shared, " ");
  }

  const amount = /(?:^|\s)(\d+(?:[.,]\d{1,2})?)\s*(?:€|eur(?:os?)?\b)?(?=\s|$)/i.exec(rest);
  if (amount) {
    out.amount = Number(amount[1].replace(",", "."));
    rest = rest.replace(amount[0], " ");
  }

  const label = rest.replace(/\s+/g, " ").trim();
  if (label) out.label = label;
  return order(out);
}

/** Clés dans un ordre fixe : nom, montant, rythme, jour, mois, commun. */
function order(p: ParsedSentence): ParsedSentence {
  const keys: (keyof ParsedSentence)[] = ["label", "amount", "every_months", "day", "month", "shared"];
  return Object.fromEntries(keys.filter((k) => p[k] !== undefined).map((k) => [k, p[k]])) as ParsedSentence;
}

// ─── Gestes : une requête chacun ─────────────────────────────────────────────

const target = (o: WriteTarget) => (o.profileId ? { profileId: o.profileId } : {});

export function fieldsOf(s: Subscription): SubscriptionFields {
  return { label: s.label, amount: s.amount, every_months: s.every_months, debit_date: s.debit_date, shared: s.shared };
}

/** Crée l'abonnement, ou le modifie (`id`). */
export function saveSubscription(fields: SubscriptionFields, o: WriteTarget & { id?: string } = {}): Promise<Subscription> {
  return o.id
    ? invoke<Subscription>("update_subscription", { ...target(o), subscriptionId: localId(o.id, o.profileId), subscription: fields })
    : invoke<Subscription>("add_subscription", { ...target(o), subscription: fields });
}

export function deleteSubscription(id: string, o: WriteTarget = {}): Promise<boolean> {
  return invoke<boolean>("delete_subscription", { ...target(o), subscriptionId: localId(id, o.profileId) });
}
