import type {
  Account, CeilingStatus, DashboardData, EnvelopeType, Household, Profile, TaxSaving,
} from "../../types";
import { ENVELOPE_LABELS } from "../../utils";
import { lastCash } from "../../utils/cash";
import type { RichText } from "../../utils/richText";
import { accountPath } from "../shell/routes";

/**
 * Calculs de la page Fiscalité & foyer, purs et testés. Ils lisent les données
 * déjà chargées (profil ou foyer fusionné, ids « profil:id ») : aucune
 * commande serveur en plus.
 */

/** Taux 2026 (LFSS 2026), identiques à src-tauri/src/exit_tax.rs. */
export const PFU_RATE = 0.314;
export const SOCIAL_RATE = 0.186;

/** Plafonds de versement 2026, miroir de src-tauri/src/envelope_rules_2026.json
 *  (un test vérifie qu'ils ne divergent pas). Le front n'importe pas le JSON :
 *  l'image Docker ne copie que src/ pour construire le front. */
export const CEILINGS_2026: Partial<Record<EnvelopeType, number>> = {
  livret_a: 22_950, ldds: 12_000, lep: 10_000, pel: 61_200, pea: 150_000, pea_pme: 225_000,
};

/** Livrets dont les intérêts ne paient ni impôt ni prélèvements sociaux. */
export const EXEMPT_TYPES: EnvelopeType[] = ["livret_a", "ldds", "lep"];
/** Enveloppes qu'on propose d'ouvrir quand un déclarant n'en a pas (le LEP
 *  dépend des revenus, le PEL n'est plus un placement d'appoint : exclus). */
const SUGGESTED_TYPES: EnvelopeType[] = ["livret_a", "ldds", "pea"];
const CEILING_ORDER: EnvelopeType[] = ["livret_a", "ldds", "lep", "pel", "pea", "pea_pme"];

export type FiscalData = Pick<
  DashboardData,
  | "accounts" | "entries" | "portfolios" | "projection" | "envelope_summaries" | "maturities"
  | "households" | "tax_savings" | "ceiling_status" | "net_worth" | "properties" | "property_updates"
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

/** Versé net « depuis l'ouverture » : même définition que le serveur
 *  (exit_tax::versed) pour que l'impôt du tableau égale celui du patrimoine. */
export function versedOf(data: Pick<FiscalData, "entries">, a: Account): number {
  if (a.total_deposits != null) return a.total_deposits;
  return a.initial_balance + data.entries.filter((e) => e.account_id === a.id).reduce((t, e) => t + e.contribution, 0);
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

export interface ExitTaxLine {
  accountId: string;
  label: string;
  owner: string;
  type: EnvelopeType;
  /** pfu : 31,4 % ; ps : PEA de plus de 5 ans, prélèvements sociaux seuls. */
  regime: "pfu" | "ps";
  rate: number;
  gain: number;
  tax: number;
  value: number;
  net: number;
}

export interface ExitTaxSummary {
  lines: ExitTaxLine[];
  /** Livrets réglementés : ni impôt ni prélèvements. */
  exempt: { count: number; value: number };
  /** AV, PER, PEE, PEL, crypto… : régimes trop variables pour une estimation honnête. */
  others: { count: number; value: number; kinds: string[] };
  totalTax: number;
}

/**
 * Impôt si tout était retiré aujourd'hui, compte par compte. Même règle que
 * src-tauri/src/exit_tax.rs : CTO = plus-values latentes des lignes ; PEA =
 * valeur − versements, au PFU avant 5 ans, aux prélèvements sociaux après ;
 * une moins-value ne crée pas d'impôt négatif.
 */
export function exitTax(data: FiscalData, members: Member[]): ExitTaxSummary {
  const matured = new Set(data.maturities.filter((m) => m.matured).map((m) => m.account_id));
  const lines: ExitTaxLine[] = [];
  const exempt = { count: 0, value: 0 };
  const others = { count: 0, value: 0, kinds: [] as string[] };
  for (const a of data.accounts) {
    const value = accountValue(data, a.id);
    const t = a.envelope_type;
    if (t === "cto" || t === "pea" || t === "pea_pme") {
      const gain = t === "cto" ? (data.portfolios[a.id]?.total_gain ?? 0) : value - versedOf(data, a);
      const regime = t !== "cto" && matured.has(a.id) ? "ps" : "pfu";
      const rate = regime === "ps" ? SOCIAL_RATE : PFU_RATE;
      const tax = Math.max(0, gain) * rate;
      lines.push({ accountId: a.id, label: a.label, owner: ownerOf(a.id, members), type: t, regime, rate, gain, tax, value, net: value - tax });
    } else if (EXEMPT_TYPES.includes(t) && !isCrypto(a)) {
      exempt.count += 1;
      exempt.value += value;
    } else {
      others.count += 1;
      others.value += value;
      const kind = isCrypto(a) ? "crypto" : t === "assurance_vie" ? "AV" : ENVELOPE_LABELS[t];
      if (!others.kinds.includes(kind)) others.kinds.push(kind);
    }
  }
  return { lines, exempt, others, totalTax: lines.reduce((s, l) => s + l.tax, 0) };
}

/** « PEA 1 103 € · CTO 749 € » : l'impôt latent regroupé par enveloppe. */
export function exitTaxByType(summary: ExitTaxSummary): RichText {
  const byType = new Map<string, number>();
  for (const l of summary.lines) {
    if (l.tax <= 0) continue;
    const k = ENVELOPE_LABELS[l.type];
    byType.set(k, (byType.get(k) ?? 0) + l.tax);
  }
  const out: RichText = [];
  [...byType.entries()].forEach(([k, v], i) => {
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

/** Enveloppes courantes qu'un membre n'a pas encore ouvertes. */
export function notOpened(data: Pick<FiscalData, "accounts">, members: Member[]): NotOpened[] {
  const out: NotOpened[] = [];
  for (const m of members) {
    const held = new Set(data.accounts.filter((a) => ownerOf(a.id, members) === m.id).map((a) => a.envelope_type));
    for (const t of SUGGESTED_TYPES) {
      if (!held.has(t)) out.push({ owner: m.id, name: m.name, type: t, ceiling: t === "pea" ? null : CEILINGS_2026[t] ?? null });
    }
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
  /** Pastille de droite : « Atteint », « dans 6 mois », « retraite ». */
  chip?: string;
  /** Date de l'échéance (frise). */
  date?: string;
  /** Lien pour compléter une date manquante. */
  href?: string;
  /** Libellé court sur la frise : « PEA · Camille ». */
  short?: string;
  /** Sous-titre sur la frise : « 5 ans atteints », « 8 ans le ». */
  shortSub?: string;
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

/**
 * Les dates qui changent la fiscalité : PEA 5 ans, assurance-vie 8 ans, PEE
 * (blocage 5 ans par versement), PER bloqué jusqu'à la retraite. Une date
 * d'ouverture manquante devient une action « Renseigner ».
 */
export function deadlines(data: Pick<FiscalData, "accounts" | "maturities">, members: Member[], today: string, foyer: boolean): Deadline[] {
  const byId = new Map(data.accounts.map((a) => [a.id, a]));
  const out: Deadline[] = [];

  for (const m of data.maturities) {
    const a = byId.get(m.account_id);
    if (!a) continue;
    const n = nameIn(a, members, foyer);
    const isAv = m.envelope_type === "assurance_vie";
    const after = isAv
      ? "abattement annuel de 4\u00a0600\u00a0€ sur les gains retirés (9\u00a0200\u00a0€ pour un couple)."
      : "retraits partiels sans clôturer le plan ; gains exonérés d'impôt sur le revenu (restent les prélèvements sociaux).";
    if (m.needs_opening_date || !m.maturity_date) {
      out.push({
        id: `maturity:${a.id}`,
        tone: "missing",
        title: `${n.full} · ${m.maturity_years} ans`,
        body: "Date d'ouverture inconnue : impossible de dire quand l'avantage fiscal commence.",
        href: accountPath(a.id),
      });
    } else if (m.matured) {
      out.push({
        id: `maturity:${a.id}`,
        tone: "done",
        title: `${n.full} · plus de ${m.maturity_years} ans`,
        body: `Depuis le ${longDate(m.maturity_date)} : ${after}`,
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
        body: `Le ${longDate(m.maturity_date)}. Ensuite, ${after}`,
        chip: monthsLabel(months),
        date: m.maturity_date,
        short: n.short,
        shortSub: `${m.maturity_years} ans le`,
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
          body: "Date d'adhésion inconnue : impossible de dire quand l'épargne est disponible.",
          href: accountPath(a.id),
        });
      } else {
        const free = addMonths(a.opening_date, 60);
        const past = free <= today;
        out.push({
          id: `pee:${a.id}`,
          tone: past ? "done" : "later",
          title: `${n.full} · blocage 5 ans`,
          body: past
            ? `Les premiers versements sont disponibles depuis le ${longDate(free)} ; chacun reste bloqué 5 ans.`
            : `Premiers versements disponibles le ${longDate(free)} ; chacun reste bloqué 5 ans (sauf déblocage anticipé).`,
          chip: past ? "Disponible" : "5 ans par versement",
          date: free,
          short: n.short,
          shortSub: past ? "premiers versements libres" : "premiers versements libres le",
        });
      }
    } else if (a.envelope_type === "per") {
      out.push({
        id: `per-lock:${a.id}`,
        tone: "locked",
        title: `${n.full} · bloqué jusqu'à la retraite`,
        body: "Sauf cas de déblocage anticipé (achat de la résidence principale, accident de la vie…).",
        chip: "retraite",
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
    raw.push({ id: "per-deadline", pct: pct(iso), done: false, title: "PER · date limite", sub: `versements déductibles\n${today.slice(0, 4)} : 31 déc.` });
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
}

export interface PerModel {
  household: Household;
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
}

/** Statuts de plafond du foyer : en foyer chaque membre apporte le même, on dédoublonne. */
export function ceilingFor(list: CeilingStatus[], householdId: string): CeilingStatus | undefined {
  return list.find((c) => c.household_id === householdId);
}

export function perModel(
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
    return { id: d.profile_id, name: name(d.profile_id), ceiling: c?.ceiling ?? null, estimated: !!c?.estimated, used, remaining: c?.remaining ?? null };
  });
  const known = declarants.filter((d) => d.ceiling != null);
  const mutualized = !!cs?.mutualized;
  const pool = mutualized && cs?.pool_ceiling != null ? cs.pool_ceiling : known.length ? known.reduce((t, d) => t + (d.ceiling ?? 0), 0) : null;
  const remaining = mutualized && cs?.pool_remaining != null
    ? cs.pool_remaining
    : known.length ? known.reduce((t, d) => t + (d.remaining ?? 0), 0) : null;
  return {
    household,
    saving,
    complete: !!saving?.complete,
    deductible: saving?.total_deductible ?? declarants.reduce((t, d) => t + d.used, 0),
    taxSaved: saving?.complete ? saving.total_saving : 0,
    tmi: saving?.complete ? saving.marginal_rate : null,
    mutualized: household.mutualize_ceilings ?? mutualized,
    ceilingState: known.length === 0 ? "missing" : known.some((d) => d.estimated) ? "estimated" : "known",
    pool,
    remaining,
    declarants,
  };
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

/** Valeur nette d'un bien pour sa quote-part : dernière estimation − capital restant dû. */
function propertyEquity(data: Pick<FiscalData, "properties" | "property_updates">, id: string): number {
  const p = data.properties.find((x) => x.id === id);
  if (!p) return 0;
  const last = data.property_updates
    .filter((u) => u.property_id === id)
    .reduce<{ date: string; estimated_value: number; crd: number } | null>((best, u) => (!best || u.date >= best.date ? u : best), null);
  const value = last ? last.estimated_value - last.crd : p.purchase_price;
  return p.share * value;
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

// ─── Phrase récit ───────────────────────────────────────────────────────────

/** « En 2026, tes versements PER t'ont fait économiser 180 € d'impôt ; il reste
 *  13 962 € à placer sans impôt sur les livrets du foyer. » null si rien à dire. */
export function fiscalNarrative(o: { year: string; taxSaved: number; room: number; foyer: boolean }): RichText | null {
  const parts: RichText = [];
  if (o.taxSaved >= 0.5) {
    const who = o.foyer ? "les versements PER du foyer ont" : "tes versements PER t'ont";
    parts.push(`En ${o.year}, ${who} fait économiser `, { money: o.taxSaved }, " d'impôt");
  }
  if (o.room >= 0.5) {
    parts.push(
      parts.length ? " ; il reste " : "Il reste ",
      { money: o.room },
      ` à placer sans impôt sur ${o.foyer ? "les livrets du foyer" : "tes livrets"}`,
    );
  }
  if (!parts.length) return null;
  parts.push(".");
  return parts;
}
