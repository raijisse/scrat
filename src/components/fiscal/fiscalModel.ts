import type {
  Account, CeilingStatus, DashboardData, EnvelopeType, Household, Profile, TaxSaving,
} from "../../types";
import { ENVELOPE_LABELS } from "../../utils";
import { lastCash } from "../../utils/cash";
import { currentOf, netOf } from "../../utils/propertyEquity";
import { avAllowanceOf, exitTaxes, exitTexts, hasVersedUnknown, isCryptoAccount, propertyExitTax, type ExitRegime } from "../../utils/exitTax";
import { normalizeLabel } from "../../utils/mergeProfiles";
import { todayLocalIso } from "../../utils/dates";
import type { RichText } from "../../utils/richText";
import { accountPath } from "../shell/routes";
import { PER_EARLY_RELEASE } from "../patrimoine/fiscal";
import { isSeparate, taxUnits } from "../../utils/foyerFiscal";

/**
 * Calculs de la page Fiscalité & foyer, purs et testés. Ils lisent les données
 * déjà chargées (profil ou foyer fusionné, ids « profil:id ») : aucune
 * commande serveur en plus.
 */

/** Taux 2026 : une seule source, utils/exitTax.ts (miroir de exit_tax.rs). */
export { PFU_RATE, SOCIAL_RATE } from "../../utils/exitTax";

/** Plafonds de versement 2026, miroir de src-tauri/src/envelope_rules_2026.json
 *  (un test vérifie qu'ils ne divergent pas). Le front n'importe pas le JSON :
 *  l'image Docker ne copie que src/ pour construire le front. */
export const CEILINGS_2026: Partial<Record<EnvelopeType, number>> = {
  livret_a: 22_950, ldds: 12_000, lep: 10_000, pel: 61_200, pea: 150_000, pea_pme: 225_000,
};

/** Livrets dont les intérêts ne paient ni impôt ni prélèvements sociaux. */
export const EXEMPT_TYPES: EnvelopeType[] = ["livret_a", "ldds", "lep"];
const CEILING_ORDER: EnvelopeType[] = ["livret_a", "ldds", "lep", "pel", "pea", "pea_pme"];

export type FiscalData = Pick<
  DashboardData,
  | "accounts" | "entries" | "portfolios" | "projection" | "envelope_summaries" | "maturities"
  | "households" | "tax_savings" | "ceiling_status" | "net_worth" | "properties" | "property_updates" | "loans"
>;

export interface Member {
  id: string;
  name: string;
}

// ─── Utilitaires ────────────────────────────────────────────────────────────

/** Titulaire d'un compte : préfixe « profil: » en foyer, sinon le seul membre. */
export function ownerOf(id: string, members: Member[]): string {
  const i = id.indexOf(":");
  if (i > 0) return id.slice(0, i);
  return members.length === 1 ? members[0].id : "";
}

/** « de Sam », « d'Ève ». */
export function ofName(name: string): string {
  return /^[aeiouyhàâäéèêëîïôöùûü]/i.test(name) ? `d'${name}` : `de ${name}`;
}

function memberName(id: string, members: Member[]): string {
  return members.find((m) => m.id === id)?.name ?? "";
}

function isCrypto(a: Pick<Account, "asset_class">): boolean {
  return a.asset_class === "crypto";
}

/** Valeur actuelle d'un compte (liquidités + lignes). */
export function accountValue(data: Pick<FiscalData, "projection" | "entries" | "accounts" | "portfolios">, id: string): number {
  const proj = data.projection?.per_account.find((p) => p.account_id === id);
  if (proj) return proj.current_balance;
  return lastCash(id, data.entries, data.accounts) + (data.portfolios[id]?.total_value ?? 0);
}

function addMonths(iso: string, n: number): string {
  const m = +iso.slice(5, 7) - 1 + n;
  const y = +iso.slice(0, 4) + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(y, mm + 1, 0)).getUTCDate();
  return `${y}-${String(mm + 1).padStart(2, "0")}-${String(Math.min(+iso.slice(8, 10), last)).padStart(2, "0")}`;
}

function dayNumber(iso: string): number {
  return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;
}

const MONTHS_LONG = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const MONTHS_SHORT = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

/** « 1er juin 2027 », « 15 mars 2026 ». */
export function longDate(iso: string): string {
  const d = +iso.slice(8, 10);
  return `${d === 1 ? "1er" : d} ${MONTHS_LONG[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
}

// ─── Impôt latent et valeur nette de sortie ─────────────────────────────────

/** Un bien vendu aujourd'hui : plus-value et impôt des quote-parts affichées. */
export interface ExitTaxPropertyLine {
  propertyId: string;
  label: string;
  usage: "secondaire" | "locatif";
  gain: number;
  tax: number;
  /** Part nette (valeur − restant dû) et ce qu'il en reste après impôt. */
  value: number;
  net: number;
}

export interface ExitTaxLine {
  accountId: string;
  label: string;
  owner: string;
  type: EnvelopeType;
  regime: ExitRegime;
  crypto: boolean;
  /** « PFU · 31,4 % », « AV · 30 % », « TMI 30 % + PFU ». */
  regimeText: string;
  /** Âge ou nature du compte, hors vue foyer : « plus de 5 ans ». */
  sub: string;
  gain: number;
  tax: number;
  value: number;
  net: number;
}

export interface ExitTaxSummary {
  lines: ExitTaxLine[];
  /** Livrets réglementés : ni impôt ni prélèvements. */
  exempt: { count: number; value: number };
  /** PEL, autres comptes, et ce qui ne s'estime pas (versé inconnu, PER sans TMI). */
  others: { count: number; value: number; kinds: string[] };
  /** Biens imposables à la plus-value (résidence secondaire, locatif), un par bien. */
  properties: ExitTaxPropertyLine[];
  totalTax: number;
  /** Un compte au versé inconnu : le total se dit « — », jamais 0 €. */
  unknown: boolean;
}

/** Nom court d'un compte dans un total : « AV », « Crypto », « PEA ». */
function shortKind(a: Pick<Account, "envelope_type" | "asset_class">): string {
  if (isCryptoAccount(a)) return "Crypto";
  return a.envelope_type === "assurance_vie" ? "AV" : ENVELOPE_LABELS[a.envelope_type];
}

function lineSub(regime: ExitRegime, type: EnvelopeType, crypto: boolean): string {
  switch (regime) {
    case "ps": return "plus de 5 ans";
    case "pfu": return crypto ? "crypto" : type === "cto" ? "compte-titres" : "moins de 5 ans";
    case "av": return "moins de 8 ans";
    case "av8": return "plus de 8 ans";
    case "per": return "sortie en capital";
    case "pee": return "épargne salariale";
  }
}

/**
 * Impôt si tout était retiré aujourd'hui, compte par compte (utils/exitTax.ts,
 * miroir de src-tauri/src/exit_tax.rs). Une moins-value ne crée pas d'impôt négatif.
 */
/** Plus-values des biens (exitTax.ts::propertyExitTax), un bien commun = une ligne. */
function propertyLines(data: FiscalData, today: string): ExitTaxPropertyLine[] {
  const groups = new Map<string, FiscalData["properties"]>();
  for (const p of data.properties) groups.set(normalizeLabel(p.label), [...(groups.get(normalizeLabel(p.label)) ?? []), p]);
  const out: ExitTaxPropertyLine[] = [];
  for (const copies of groups.values()) {
    const ref = data.net_worth.properties.find((s) => copies.some((c) => c.id === s.property_id))?.property_id ?? copies[0].id;
    const { value, crd } = currentOf(data, ref, today);
    const taxes = copies.map((c) => propertyExitTax(c, value, today)).filter((t) => t != null);
    const usage = copies[0].usage;
    if (!taxes.length || (usage !== "secondaire" && usage !== "locatif")) continue;
    const share = copies.reduce((t, c) => t + c.share, 0);
    const tax = taxes.reduce((t, x) => t + x.tax, 0);
    out.push({
      propertyId: ref, label: copies[0].label, usage,
      gain: taxes.reduce((t, x) => t + x.gain, 0), tax, value: share * (value - crd), net: share * (value - crd) - tax,
    });
  }
  return out;
}

export function exitTax(data: FiscalData, members: Member[], today = todayLocalIso()): ExitTaxSummary {
  const estimates = exitTaxes(data, (id) => ownerOf(id, members));
  const lines: ExitTaxLine[] = [];
  const exempt = { count: 0, value: 0 };
  const others = { count: 0, value: 0, kinds: [] as string[] };
  for (const a of data.accounts) {
    const value = accountValue(data, a.id);
    const t = a.envelope_type;
    const e = estimates.get(a.id);
    if (e?.estimated) {
      lines.push({
        accountId: a.id, label: a.label, owner: ownerOf(a.id, members), type: t, regime: e.regime, crypto: e.crypto,
        regimeText: exitTexts(e, t).regime, sub: lineSub(e.regime, t, e.crypto),
        gain: e.gain, tax: e.tax, value, net: value - e.tax,
      });
    } else if (EXEMPT_TYPES.includes(t) && !isCrypto(a)) {
      exempt.count += 1;
      exempt.value += value;
    } else {
      others.count += 1;
      others.value += value;
      const kind = `${shortKind(a)}${!e ? "" : e.reason === "tmi" ? " sans TMI" : " (versé inconnu)"}`;
      if (!others.kinds.includes(kind)) others.kinds.push(kind);
    }
  }
  const properties = propertyLines(data, today);
  return {
    lines, exempt, others, properties,
    totalTax: lines.reduce((s, l) => s + l.tax, 0) + properties.reduce((s, p) => s + p.tax, 0),
    unknown: hasVersedUnknown(estimates),
  };
}

/** « PER 1 571 € · PEA 1 103 € · CTO 749 € » : l'impôt latent par enveloppe,
 *  les trois plus lourdes (le tableau détaille le reste). */
export function exitTaxByType(summary: ExitTaxSummary): RichText {
  const byType = new Map<string, number>();
  for (const l of summary.lines) {
    if (l.tax <= 0) continue;
    const k = l.crypto ? "Crypto" : l.type === "assurance_vie" ? "AV" : ENVELOPE_LABELS[l.type];
    byType.set(k, (byType.get(k) ?? 0) + l.tax);
  }
  const out: RichText = [];
  [...byType.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).forEach(([k, v], i) => {
    if (i > 0) out.push(" · ");
    out.push(`${k} `, { money: v });
  });
  return out;
}

// ─── Plafonds de versement ──────────────────────────────────────────────────

export interface CeilingRow {
  accountId: string;
  owner: string;
  label: string;
  type: EnvelopeType;
  basis: "balance" | "deposits";
  used: number;
  ceiling: number;
  remaining: number;
  pct: number;
  full: boolean;
}

/** Un plafond par compte réglementé, triés par enveloppe puis par membre. */
export function ceilingRows(data: Pick<FiscalData, "envelope_summaries" | "accounts">, members: Member[]): CeilingRow[] {
  // Le résumé porte le nom de l'enveloppe (« PEA ») ; on affiche celui du compte.
  const labelOf = new Map(data.accounts.map((a) => [a.id, a.label]));
  const rank = (id: string) => {
    const i = members.findIndex((m) => m.id === ownerOf(id, members));
    return i < 0 ? members.length : i;
  };
  return data.envelope_summaries
    .filter((e) => e.plafond != null && e.plafond > 0 && e.basis != null)
    .map((e) => ({
      accountId: e.account_id,
      owner: ownerOf(e.account_id, members),
      label: labelOf.get(e.account_id) ?? e.label,
      type: e.envelope_type,
      basis: e.basis as "balance" | "deposits",
      used: e.basis_amount,
      ceiling: e.plafond as number,
      remaining: Math.max(0, e.remaining),
      pct: e.pct,
      full: e.pct >= 100,
    }))
    .sort((a, b) => CEILING_ORDER.indexOf(a.type) - CEILING_ORDER.indexOf(b.type) || rank(a.accountId) - rank(b.accountId));
}

/** Ce qui peut encore aller sur les livrets exonérés. */
export function livretRoom(rows: CeilingRow[]): number {
  return rows.filter((r) => EXEMPT_TYPES.includes(r.type)).reduce((t, r) => t + r.remaining, 0);
}

export interface NotOpened {
  owner: string;
  name: string;
  type: EnvelopeType;
  ceiling: number | null;
}

/**
 * Le LDDS qu'un membre n'a pas, seulement quand son Livret A est plein : c'est
 * là que la question se pose. Une liste permanente « pas encore ouvert »
 * supposait la situation de chacun. (Le LDDS n'a pas de condition de revenus,
 * contrairement au LEP : tout majeur résident fiscal peut en ouvrir un.)
 */
export function notOpened(data: Pick<FiscalData, "accounts" | "envelope_summaries">, members: Member[]): NotOpened[] {
  const out: NotOpened[] = [];
  for (const m of members) {
    const mine = data.accounts.filter((a) => ownerOf(a.id, members) === m.id);
    if (mine.some((a) => a.envelope_type === "ldds")) continue;
    const livretAFull = mine.some(
      (a) => a.envelope_type === "livret_a" && (data.envelope_summaries.find((e) => e.account_id === a.id)?.pct ?? 0) >= 100,
    );
    if (livretAFull) out.push({ owner: m.id, name: m.name, type: "ldds", ceiling: CEILINGS_2026.ldds ?? null });
  }
  return out;
}

// ─── Échéances ──────────────────────────────────────────────────────────────

export type DeadlineTone = "done" | "soon" | "later" | "missing" | "locked";

export interface Deadline {
  id: string;
  tone: DeadlineTone;
  title: string;
  body: string;
  /** Pastille de droite : « Atteint », « dans 6 mois ». */
  chip?: string;
  /** Date de l'échéance (frise). */
  date?: string;
  /** Lien pour compléter une date manquante. */
  href?: string;
  /** Libellé court sur la frise : « PEA · Camille ». */
  short?: string;
  /** Sous-titre sur la frise : « 5 ans atteints », « 8 ans ». */
  shortSub?: string;
  /** Précision derrière l'icône « i » du texte. */
  info?: string;
}

const TONE_ORDER: Record<DeadlineTone, number> = { done: 0, soon: 1, later: 2, missing: 3, locked: 4 };


/** Nom d'un compte dans une phrase : « PEA de Camille » en foyer, son libellé sinon. */
function nameIn(a: Account, members: Member[], foyer: boolean): { full: string; short: string } {
  const owner = memberName(ownerOf(a.id, members), members);
  const type = ENVELOPE_LABELS[a.envelope_type];
  if (foyer && owner) return { full: `${type} ${ofName(owner)}`, short: `${type} · ${owner}` };
  return { full: a.label, short: type };
}

function monthsLabel(n: number): string {
  if (n <= 0) return "ce mois-ci";
  if (n < 24) return `dans ${n} mois`;
  return `dans ${Math.round(n / 12)} ans`;
}

/** « 9 200 € » avec espaces insécables : sur téléphone, « 4 / 600 € » se coupait. */
const legalAmount = (n: number) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0")}\u00a0€`;

/**
 * Les dates qui changent la fiscalité : PEA 5 ans, assurance-vie 8 ans, PEE
 * (blocage 5 ans par versement), PER bloqué jusqu'à la retraite. Une date
 * d'ouverture manquante devient une action « Renseigner ». Une échéance
 * atteinte ne redit pas sa date (sur la frise) ; le texte, sans point final,
 * dit ce qui change. L'abattement AV est celui du foyer fiscal du titulaire.
 */
export function deadlines(
  data: Pick<FiscalData, "accounts" | "maturities"> & Partial<Pick<FiscalData, "households">>,
  members: Member[],
  today: string,
  foyer: boolean,
): Deadline[] {
  const byId = new Map(data.accounts.map((a) => [a.id, a]));
  const out: Deadline[] = [];

  for (const m of data.maturities) {
    const a = byId.get(m.account_id);
    if (!a) continue;
    const n = nameIn(a, members, foyer);
    const isAv = m.envelope_type === "assurance_vie";
    const owner = ownerOf(a.id, members);
    const after = isAv
      ? `abattement de ${legalAmount(avAllowanceOf(data.households, owner))}/an sur les gains`
      : "retraits sans fermer le plan · gains exonérés d'impôt sur le revenu";
    if (m.needs_opening_date || !m.maturity_date) {
      out.push({
        id: `maturity:${a.id}`,
        tone: "missing",
        title: `${n.full} · ${m.maturity_years} ans`,
        // « manquante » : le lien « Renseigner » suit.
        body: "Date d'ouverture manquante",
        href: accountPath(a.id),
      });
    } else if (m.matured) {
      out.push({
        id: `maturity:${a.id}`,
        tone: "done",
        title: `${n.full} · ${m.maturity_years} ans`,
        body: after.charAt(0).toUpperCase() + after.slice(1),
        chip: "Atteint",
        date: m.maturity_date,
        short: n.short,
        shortSub: `${m.maturity_years} ans atteints`,
      });
    } else {
      const months = m.months_remaining ?? Math.max(0, Math.round((dayNumber(m.maturity_date) - dayNumber(today)) / 30.44));
      out.push({
        id: `maturity:${a.id}`,
        tone: months <= 12 ? "soon" : "later",
        title: `${n.full} · ${m.maturity_years} ans`,
        body: `Le ${longDate(m.maturity_date)}, puis ${after}`,
        chip: monthsLabel(months),
        date: m.maturity_date,
        short: n.short,
        shortSub: `${m.maturity_years} ans`,
      });
    }
  }

  for (const a of data.accounts) {
    const n = nameIn(a, members, foyer);
    if (a.envelope_type === "pee") {
      if (!a.opening_date) {
        out.push({
          id: `pee:${a.id}`,
          tone: "missing",
          title: `${n.full} · blocage 5 ans`,
          body: "Date d'adhésion manquante",
          href: accountPath(a.id),
        });
      } else {
        const free = addMonths(a.opening_date, 60);
        const past = free <= today;
        out.push({
          id: `pee:${a.id}`,
          tone: past ? "done" : "later",
          title: `${n.full} · blocage 5 ans`,
          body: past ? `Premiers versements libres depuis le ${longDate(free)}` : `Premiers versements libres le ${longDate(free)}`,
          chip: past ? "Disponible" : "5 ans par versement",
          date: free,
          short: n.short,
          shortSub: "déblocage",
        });
      }
    } else if (a.envelope_type === "per") {
      out.push({
        id: `per-lock:${a.id}`,
        tone: "locked",
        // Pas de pastille « retraite » : le titre le dit.
        title: `${n.full} · bloqué jusqu'à la retraite`,
        body: "Sauf déblocage anticipé",
        info: PER_EARLY_RELEASE,
      });
    }
  }
  return out.sort((x, y) => TONE_ORDER[x.tone] - TONE_ORDER[y.tone] || (x.date ?? "9").localeCompare(y.date ?? "9"));
}

export interface TimelineEvent {
  id: string;
  pct: number;
  done: boolean;
  title: string;
  sub: string;
  /** 0 : libellé sous l'axe ; 1 : décalé d'une ligne (événements trop proches). */
  row: 0 | 1;
}

export interface TimelineModel {
  todayPct: number;
  ticks: { label: string; pct: number }[];
  events: TimelineEvent[];
}

/** Frise de « aujourd'hui − 12 mois » à « + 15 mois », graduée par semestre. */
export function timeline(items: Deadline[], today: string, perDeadline: boolean): TimelineModel {
  const start = addMonths(today, -12);
  const end = addMonths(today, 15);
  const span = dayNumber(end) - dayNumber(start);
  const pct = (iso: string) => Math.round(((dayNumber(iso) - dayNumber(start)) / span) * 10_000) / 100;
  const ticks: TimelineModel["ticks"] = [];
  for (let y = +start.slice(0, 4); y <= +end.slice(0, 4); y++) {
    for (const mm of ["01", "07"]) {
      const iso = `${y}-${mm}-01`;
      if (iso >= start && iso <= end) ticks.push({ label: `${MONTHS_SHORT[+mm - 1]} ${String(y).slice(2)}`, pct: pct(iso) });
    }
  }
  const raw = items
    .filter((d) => d.date && d.date >= start && d.date <= end)
    .map((d) => ({ id: d.id, pct: pct(d.date!), done: d.date! <= today, title: d.short ?? d.title, sub: `${d.shortSub ?? ""}\n${longDate(d.date!)}`.trim() }));
  if (perDeadline) {
    const iso = `${today.slice(0, 4)}-12-31`;
    raw.push({ id: "per-deadline", pct: pct(iso), done: false, title: "PER · déduction", sub: longDate(iso) });
  }
  raw.sort((a, b) => a.pct - b.pct);
  // Deux libellés de 190 px ne tiennent pas à moins de ~17 % l'un de l'autre.
  const events: TimelineEvent[] = [];
  let last0 = -100;
  for (const e of raw) {
    const row: 0 | 1 = e.pct - last0 < 17 ? 1 : 0;
    if (row === 0) last0 = e.pct;
    events.push({ ...e, row });
  }
  return { todayPct: pct(today), ticks, events };
}

// ─── PER et impôt sur le revenu ─────────────────────────────────────────────

export interface PerDeclarant {
  id: string;
  name: string;
  ceiling: number | null;
  estimated: boolean;
  used: number;
  remaining: number | null;
  /** 70 ans ou plus cette année : ses versements ne se déduisent plus. */
  closed: boolean;
}

/** Un foyer fiscal du modèle : le foyer marié, ou une personne en couple. */
export interface PerUnit {
  /** Id du foyer fiscal (simulate_per_contribution). */
  id: string;
  profileIds: string[];
  /** Prénom(s) de ses déclarants. */
  name: string;
  tmi: number | null;
  remaining: number | null;
  complete: boolean;
}

export interface PerModel {
  household: Household;
  /** Foyers fiscaux réunis : un (mariés, ou vue profil), ou un par personne en couple. */
  units: PerUnit[];
  saving: TaxSaving | null;
  /** Revenu et parts renseignés : l'économie d'impôt est calculable. */
  complete: boolean;
  deductible: number;
  taxSaved: number;
  tmi: number | null;
  mutualized: boolean;
  /** known : plafonds de l'avis ; estimated : 10 % des revenus ; missing : aucun suivi. */
  ceilingState: "known" | "estimated" | "missing";
  /** Plafond du foyer (somme, ou pot mutualisé) ; null si inconnu. */
  pool: number | null;
  remaining: number | null;
  declarants: PerDeclarant[];
  /** Tous les déclarants ont 70 ans ou plus : plus rien n'est déductible. */
  allClosed: boolean;
}

/** Statuts de plafond du foyer : en foyer chaque membre apporte le même, on dédoublonne. */
export function ceilingFor(list: CeilingStatus[], householdId: string): CeilingStatus | undefined {
  return list.find((c) => c.household_id === householdId);
}

/**
 * Le PER du foyer : un foyer fiscal (couple marié, profil seul, ou le foyer
 * fiscal d'une personne en couple), ou, en vue foyer d'un couple en couple,
 * la somme des foyers fiscaux de chacun — chacun sa TMI, son plafond, jamais
 * mutualisés.
 */
export function perModel(
  data: Pick<FiscalData, "tax_savings" | "ceiling_status">,
  household: Household,
  profiles: Pick<Profile, "id" | "name">[],
): PerModel {
  if (!isSeparate(household)) return unitModel(data, household, profiles);
  const ms = taxUnits(household).map((u) => unitModel(data, u, profiles));
  const declarants = ms.flatMap((m) => m.declarants);
  const known = declarants.filter((d) => d.ceiling != null);
  const sumOf = (pick: (m: PerModel) => number | null) =>
    ms.some((m) => pick(m) != null) ? ms.reduce((t, m) => t + (pick(m) ?? 0), 0) : null;
  const tmis = [...new Set(ms.filter((m) => m.complete).map((m) => m.tmi))];
  return {
    household,
    units: ms.flatMap((m) => m.units),
    saving: null,
    complete: ms.some((m) => m.complete),
    deductible: ms.reduce((t, m) => t + m.deductible, 0),
    taxSaved: ms.reduce((t, m) => t + m.taxSaved, 0),
    // Une seule TMI si tous la partagent ; sinon celle de chacun (units).
    tmi: tmis.length === 1 && ms.every((m) => m.complete) ? tmis[0] : null,
    mutualized: false,
    ceilingState: known.length === 0 ? "missing" : known.some((d) => d.estimated) ? "estimated" : "known",
    pool: sumOf((m) => m.pool),
    remaining: sumOf((m) => m.remaining),
    declarants,
    allClosed: declarants.length > 0 && declarants.every((d) => d.closed),
  };
}

function unitModel(
  data: Pick<FiscalData, "tax_savings" | "ceiling_status">,
  household: Household,
  profiles: Pick<Profile, "id" | "name">[],
): PerModel {
  const saving = data.tax_savings.find((s) => s.household_id === household.id) ?? null;
  const cs = ceilingFor(data.ceiling_status, household.id);
  const name = (id: string) => profiles.find((p) => p.id === id)?.name ?? id;
  const declarants: PerDeclarant[] = household.declarants.map((d) => {
    const c = cs?.per_declarant.find((x) => x.profile_id === d.profile_id);
    const used = c?.used ?? saving?.per_declarant.find((x) => x.profile_id === d.profile_id)?.deductible ?? 0;
    return {
      id: d.profile_id, name: name(d.profile_id), ceiling: c?.ceiling ?? null, estimated: !!c?.estimated, used,
      remaining: c?.remaining ?? null, closed: !!c?.closed,
    };
  });
  const known = declarants.filter((d) => d.ceiling != null);
  const mutualized = !!cs?.mutualized;
  const pool = mutualized && cs?.pool_ceiling != null ? cs.pool_ceiling : known.length ? known.reduce((t, d) => t + (d.ceiling ?? 0), 0) : null;
  const remaining = mutualized && cs?.pool_remaining != null
    ? cs.pool_remaining
    : known.length ? known.reduce((t, d) => t + (d.remaining ?? 0), 0) : null;
  const tmi = saving?.complete ? saving.marginal_rate : null;
  return {
    household,
    units: [{
      id: household.id,
      profileIds: household.declarants.map((d) => d.profile_id),
      name: declarants.map((d) => d.name).join(" & "),
      tmi,
      remaining: mutualized && cs?.pool_remaining != null ? cs.pool_remaining : known.length ? known.reduce((t, d) => t + (d.remaining ?? 0), 0) : null,
      complete: !!saving?.complete,
    }],
    saving,
    complete: !!saving?.complete,
    deductible: saving?.total_deductible ?? declarants.reduce((t, d) => t + d.used, 0),
    taxSaved: saving?.complete ? saving.total_saving : 0,
    tmi,
    mutualized: household.mutualize_ceilings ?? mutualized,
    ceilingState: known.length === 0 ? "missing" : known.some((d) => d.estimated) ? "estimated" : "known",
    pool,
    remaining,
    declarants,
    allClosed: declarants.length > 0 && declarants.every((d) => d.closed),
  };
}

// ─── Déclaration de printemps ───────────────────────────────────────────────

export interface DeclarationLine {
  /** Case ou formulaire : « 6NS », « 6QR », « 3916 ». */
  box: string;
  /** Déclarant (case PER) ou compte (3916) ; vide pour une case à cocher. */
  who: string;
  /** Montant à reporter (cases PER). */
  amount?: number;
  /** Ce qu'il y a à faire, sans montant : « à cocher ». */
  text?: string;
}

export interface DeclarationModel {
  /** Année de la déclaration (printemps) et des revenus déclarés. */
  year: number;
  incomeYear: number;
  lines: DeclarationLine[];
}

/** Cases des versements PER par déclarant, dans l'ordre du foyer (formulaire
 *  2042, campagne 2026 ; le formulaire 2027 n'est pas publié au 25/11/2026). */
const PER_BOXES = ["6NS", "6NT", "6NU"];

/** La carte paraît du 1er avril (ouverture de la déclaration en ligne, le
 *  9 avril en 2026) jusqu'à la mi-juin (dernière date limite, le 4 juin en 2026). */
export function declarationOpen(today: string): boolean {
  const y = today.slice(0, 4);
  return today >= `${y}-04-01` && today <= `${y}-06-15`;
}

/**
 * Déclaration de printemps, revenus de l'an passé : les versements PER à
 * reporter (6NS, 6NT, 6NU), la mutualisation (6QR) quand elle sert, et les
 * comptes tenus hors de France (3916 : 1 500 € d'amende par compte oublié,
 * CGI art. 1736). null hors saison ou quand il n'y a rien à reporter.
 * `today` injectable : la saison se teste à n'importe quelle date.
 */
export function declarationModel(
  data: Pick<FiscalData, "tax_savings" | "accounts">,
  household: Household | null,
  members: Member[],
  profiles: Pick<Profile, "id" | "name">[],
  today: string,
): DeclarationModel | null {
  if (!declarationOpen(today)) return null;
  const year = +today.slice(0, 4);
  const lines: DeclarationLine[] = [];
  const name = (id: string) => profiles.find((p) => p.id === id)?.name ?? id;
  const hasPer = data.accounts.some((a) => a.envelope_type === "per");
  // Une déclaration par foyer fiscal : en couple, chacun la sienne (sa case
  // 6NS, jamais de 6QR) ; mariés ou pacsés, une seule (6NS, 6NT…).
  for (const unit of household ? taxUnits(household) : []) {
    const decl = data.tax_savings.find((s) => s.household_id === unit.id)?.declaration;
    if (!decl || decl.income_year !== year - 1 || !(hasPer || decl.per_declarant.some((d) => d.deductible > 0))) continue;
    decl.per_declarant.slice(0, PER_BOXES.length).forEach((d, i) => {
      lines.push({ box: PER_BOXES[i], who: name(d.profile_id), amount: d.deductible });
    });
    if (decl.mutualize) lines.push({ box: "6QR", who: "", text: "à cocher" });
  }
  for (const a of data.accounts.filter((x) => x.abroad)) {
    const owner = memberName(ownerOf(a.id, members), members);
    lines.push({ box: "3916", who: a.id.includes(":") && owner ? `${a.label} ${ofName(owner)}` : a.label });
  }
  return lines.length ? { year, incomeYear: year - 1, lines } : null;
}

// ─── Parts du foyer ─────────────────────────────────────────────────────────

export interface ShareRow {
  id: string;
  name: string;
  savings: number;
  property: number;
  net: number;
  versedYear: number;
  income: number | null;
  /** Part du patrimoine net du foyer, 0–100. */
  pct: number;
}

/** Valeur nette d'un bien pour sa quote-part : dernière estimation − capital restant dû du jour. */
function propertyEquity(data: Pick<FiscalData, "properties" | "property_updates" | "loans">, id: string): number {
  const p = data.properties.find((x) => x.id === id);
  return p ? p.share * netOf(currentOf(data, id)) : 0;
}

export function householdShares(data: FiscalData, members: Member[], household: Household | null, year: string): ShareRow[] {
  const rows = members.map((m) => {
    const accounts = data.accounts.filter((a) => ownerOf(a.id, members) === m.id);
    const ids = new Set(accounts.map((a) => a.id));
    const savings = accounts.reduce((t, a) => t + accountValue(data, a.id), 0);
    const property = data.properties.filter((p) => ownerOf(p.id, members) === m.id).reduce((t, p) => t + propertyEquity(data, p.id), 0);
    const versedYear = data.entries.filter((e) => ids.has(e.account_id) && e.date.startsWith(year)).reduce((t, e) => t + e.contribution, 0);
    const income = household?.declarants.find((d) => d.profile_id === m.id)?.taxable_income ?? null;
    return { id: m.id, name: m.name, savings, property, net: savings + property, versedYear, income, pct: 0 };
  });
  const total = rows.reduce((t, r) => t + Math.max(0, r.net), 0);
  return rows.map((r) => ({ ...r, pct: total > 0 ? (Math.max(0, r.net) / total) * 100 : 0 }));
}

/** Libellé de la ligne immobilière : « Appartement Lyon 7e (50 %) » s'il n'y a qu'un bien partagé à parts égales. */
export function propertyRowLabel(data: Pick<FiscalData, "properties">): string {
  const labels = [...new Set(data.properties.map((p) => p.label.trim()))];
  if (labels.length !== 1) return "Immobilier (quote-parts)";
  const shares = [...new Set(data.properties.map((p) => Math.round(p.share * 100)))];
  return shares.length === 1 ? `${labels[0]} (${shares[0]} %)` : labels[0];
}
