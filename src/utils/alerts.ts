import type { Account, DashboardData, EnvelopeSummary, Profile } from "../types";
import { fmtPct } from "./format";
import { fmtSince } from "./perfDisplay";
import type { RichText } from "./richText";
import { todayLocalIso } from "./dates";
import { withPlans } from "./plans";
import { avAllowanceOf, exitTaxes, versedUnknown } from "./exitTax";
import { ctoLatentLosses, realizedByAccount } from "./realized";
import { taxGroups } from "./foyerFiscal";
import { taxFreeWithdrawal } from "./avAllowance";
import { accountPath, foyerFieldPath } from "../components/shell/routes";
import { kindOf, type ProjectsView } from "./projects";
import type { ProjectPlan } from "./projectPlan";
import type { PriceAlert } from "../types";
import { alertHit } from "./market";

/**
 * Moteur « À surveiller » : quelques règles déterministes sur les données déjà
 * chargées, triées par urgence. Ambre = une action est attendue ; violet = une
 * information (échéance proche, plafond presque plein) ; « ok » = échéance
 * atteinte, en violet elle aussi — jamais en vert, réservé à la performance.
 * Chaque élément : un titre et au plus UNE ligne courte (le chiffre en jeu,
 * sans explication ni parenthèse), sans point final.
 */

export type InsightTone = "warn" | "info" | "ok";
export type InsightIcon = "alert" | "fisc" | "clock" | "layers" | "check" | "refresh" | "cal" | "pencil";

export interface Insight {
  /** Stable d'un rendu à l'autre (clé React, mémorisation d'un « vu »). */
  id: string;
  tone: InsightTone;
  icon: InsightIcon;
  title: RichText;
  body: RichText;
  /** Route cible : /fiscalite, /patrimoine/:id, /point. */
  href: string;
  /** Alerte de situation (plafond, échéance) : clé de son « vu », titulaire
   *  nommé (« ceiling-full:eva:livret-a »). Absente pour une action attendue
   *  (PER, relevés) : elle reste jusqu'à ce que l'action soit faite. */
  seenKey?: string;
  /** « N infos à compléter » : chaque info, avec le champ qu'elle ouvre. */
  items?: { id: string; title: RichText; href: string }[];
  /** Alerte qui en regroupe plusieurs : vue quand chacune de ces clés l'est
   *  (une par info et par personne, les mêmes en vue perso et en foyer). */
  seenKeys?: string[];
}

/** Ouvre la feuille « À compléter » de l'accueil. */
export const TODO_HREF = "/?a-completer";

export interface InsightOptions {
  /** Date du jour « AAAA-MM-JJ ». */
  today?: string;
  /** Profils connus : en foyer, les ids de compte sont « <profil>:<id> » et
   *  l'élément nomme le titulaire (« LEP de Sam »). L'année de naissance
   *  retire le rappel PER des 70 ans et plus. */
  profiles?: Pick<Profile, "id" | "name" | "birth_year">[];
  /** Au plus N éléments (4 desktop, 3 mobile). */
  limit?: number;
  /** Profil affiché hors foyer (ids non préfixés) : son foyer fiscal fixe
   *  l'abattement d'assurance-vie annoncé. */
  profileId?: string;
  /** Projets du périmètre : ce qui manque à la réserve et aux parts, et les
   *  projets arrivés à leur date. */
  projects?: ProjectsView;
  /** Plan de chaque projet du second moteur, par clé de ligne : « il manque » à la date. */
  plans?: Record<string, ProjectPlan>;
  /** Marchés : les alertes de prix des personnes du périmètre et les cours du moment. */
  market?: {
    alerts: (PriceAlert & { profileId: string; label: string; currency?: string })[];
    prices: Record<string, number>;
  };
}

type Data = Pick<
  DashboardData,
  | "accounts"
  | "entries"
  | "positions"
  | "envelope_summaries"
  | "maturities"
  | "ceiling_status"
  | "tax_savings"
  | "households"
  | "projection"
> & Partial<Pick<DashboardData, "plans" | "portfolios" | "operations">>;

/** Plafond cumulé des versements PEA + PEA-PME d'une personne (art. L221-32-2). */
export const PEA_PME_COMBINED_CEILING = 225_000;
const NEAR_FULL_PCT = 90;
const RECENT_MATURITY_DAYS = 92;

const MONTHS_SHORT = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

function daysBetween(a: string, b: string): number {
  const t = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  return Math.round((t(b) - t(a)) / 86_400_000);
}

function addMonths(iso: string, n: number): string {
  const m = +iso.slice(5, 7) - 1 + n;
  const y = +iso.slice(0, 4) + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(y, mm + 1, 0)).getUTCDate();
  return `${y}-${String(mm + 1).padStart(2, "0")}-${String(Math.min(+iso.slice(8, 10), last)).padStart(2, "0")}`;
}

/** PER : un versement à 70 ans ou plus n'est plus déductible (LF 2026, art. 9) ;
 *  sans la date, toute l'année des 70 ans (miroir de tax.rs::per_deduction_closed). */
export function perDeductionClosed(birthYear: number | null | undefined, year: number): boolean {
  return birthYear != null && year - birthYear >= 70;
}

/** Le plafond PER de l'avis vaut pour `year` (miroir de tax.rs::resolve_ceiling). */
function ceilingOfYear(d: { ceiling_mode?: string; ceiling_amount?: number | null; ceiling_year?: number | null }, year: number): boolean {
  return d.ceiling_mode === "exact" && d.ceiling_amount != null && (d.ceiling_year ?? 2026) === year;
}

/** Un relevé est périmé au-delà de deux mois civils (le point est mensuel :
 *  un mois sauté passe, deux se voient). */
export function isStaleReading(lastEntryDate: string | null, today: string): boolean {
  return lastEntryDate !== null && addMonths(lastEntryDate, 2) < today;
}

/** « de Sam », « d'Ève » : élision devant une voyelle ou un h muet. */
function ofName(name: string): string {
  return /^[aeiouyhàâäéèêëîïôöùûü]/i.test(name) ? `d'${name}` : `de ${name}`;
}

/** « LEP de Sam » en foyer (id préfixé par un profil connu), « LEP » sinon. */
export function accountName(acc: Pick<Account, "id" | "label">, profiles: Pick<Profile, "id" | "name">[] = []): string {
  const i = acc.id.indexOf(":");
  const owner = i > 0 ? profiles.find((p) => p.id === acc.id.slice(0, i)) : undefined;
  return owner ? `${acc.label} ${ofName(owner.name)}` : acc.label;
}

/** Profil propriétaire d'un id préfixé, ou « » hors foyer. */
function ownerOf(id: string): string {
  const i = id.indexOf(":");
  return i > 0 ? id.slice(0, i) : "";
}

function acctHref(id: string): string {
  return `/patrimoine/${encodeURIComponent(id)}`;
}

/** Mois civil lisible : « déc. 2027 ». */
function monthLabel(iso: string): string {
  return `${MONTHS_SHORT[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
}

/** « A », « A et B », « A, B et C », « A, B, C et 2 autres ». */
function listFr(names: string[], max = 3): string {
  if (names.length > max) return `${names.slice(0, max).join(", ")} et ${names.length - max} autre${names.length - max > 1 ? "s" : ""}`;
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} et ${names[names.length - 1]}`;
}

interface Ranked extends Insight {
  rank: number;
}

const TONE_ORDER: Record<InsightTone, number> = { warn: 0, info: 1, ok: 2 };

/**
 * Éléments « À surveiller », triés : ambre d'abord, puis information, puis
 * échéances atteintes ; à ton égal, par règle (plafond atteint, PER, relevé
 * périmé, PEA-PME, échéance proche, plafond presque plein).
 */
export function buildInsights(data: Data, opts: InsightOptions = {}): Insight[] {
  const today = opts.today ?? todayLocalIso();
  const profiles = opts.profiles ?? [];
  const byId = new Map(data.accounts.map((a) => [a.id, a]));
  const name = (id: string, fallback: string) => accountName(byId.get(id) ?? { id, label: fallback }, profiles);
  const self = opts.profileId ?? "";
  // Clé du « vu » : le titulaire toujours nommé, en vue perso comme en foyer.
  const seen = (kind: string, subject: string) => {
    const q = ownerOf(subject) ? subject : self ? `${self}:${subject}` : "";
    return q ? { seenKey: `${kind}:${q}` } : {};
  };
  // Une situation qui revient chaque année : vue cette année, elle revient la suivante.
  const seenYear = (kind: string, subject: string, y: string) => {
    const k = seen(kind, subject).seenKey;
    return k ? { seenKey: `${k}#${y}` } : {};
  };
  const out: Ranked[] = [];

  // 1 · Plafonds réglementés atteints, et l'enveloppe du même titulaire qui a
  //     encore de la marge, pour dire où vont les prochains versements.
  const capped = data.envelope_summaries.filter((e) => e.plafond != null && e.plafond > 0);
  for (const e of capped.filter((x) => x.pct >= 100)) {
    const room = capped
      .filter((x) => x.account_id !== e.account_id && ownerOf(x.account_id) === ownerOf(e.account_id) && x.pct < 100 && x.basis === "balance")
      .sort((a, b) => b.remaining - a.remaining)[0];
    // L'essentiel est où verser ensuite ; à défaut, le dépassement.
    const body: RichText = room
      ? ["Reste ", { money: room.remaining }, " sur le ", name(room.account_id, room.label)]
      : [{ money: e.basis_amount }, " / ", { money: e.plafond! }];
    out.push({
      id: `ceiling-full:${e.account_id}`,
      tone: "warn",
      icon: "alert",
      title: [`${name(e.account_id, e.label)} : plafond atteint`],
      body,
      href: acctHref(e.account_id),
      rank: 10,
      ...seen("ceiling-full", e.account_id),
    });
  }

  // 2 · PER : le rappel de verser avant le 31 décembre, et l'impôt en jeu au
  //     taux marginal du foyer (la TMI elle-même est dans Fiscalité).
  // TMI du foyer fiscal de chaque statut de plafond (en couple, un par personne).
  const tmiOf = (householdId: string) => data.tax_savings.find((s) => s.household_id === householdId && s.complete)?.marginal_rate ?? null;
  const rates = [...new Set(data.tax_savings.filter((s) => s.complete).map((s) => s.marginal_rate))];
  const commonTmi = rates.length === 1 ? rates[0] : null;
  const hasPer = data.accounts.some((a) => a.envelope_type === "per");
  const year = today.slice(0, 4);
  const deadline = `31 déc. ${year}`;
  const yearEndSoon = daysBetween(today, `${year}-12-31`) <= 92;
  // Sans TMI, le motif de la date reste la déduction.
  const deductible: RichText = ["Déductible du revenu imposable"];
  // En foyer, chaque profil apporte le même statut de foyer : un seul élément.
  const households = [...new Map(data.ceiling_status.map((c) => [c.household_id, c])).values()];
  // Pas de rappel à qui verse déjà : un versement programmé actif sur ses PER,
  // ou un versement il y a moins de 3 mois (tri de « À surveiller », R1).
  const perAccounts = (owners: string[] | null) =>
    data.accounts.filter((a) => a.envelope_type === "per" && (owners == null || owners.includes(ownerOf(a.id) || self)));
  const lastPayment = (accs: Account[]) =>
    data.entries.reduce<string | null>(
      (last, e) => (e.contribution > 0 && accs.some((a) => a.id === e.account_id) && (last == null || e.date > last) ? e.date : last),
      null,
    );
  const activePlan = (accs: Account[]) =>
    (data.plans ?? []).some(
      (p) => accs.some((a) => a.id === p.account_id) && !p.paused && p.start_date <= today && (!p.end_date || p.end_date >= today),
    );
  const quietPer = (accs: Account[]) => {
    const last = lastPayment(accs);
    return !activePlan(accs) && (last == null || addMonths(last, 3) <= today);
  };
  // « Vu » du rappel : il revient chaque trimestre. La clé ne dépend que de la
  // date, pas des PER visibles : la même en vue perso et en foyer.
  const perSituation = () => `#${year}#Q${Math.floor((+today.slice(5, 7) - 1) / 3) + 1}`;
  const seenAt = (kind: string, subject: string, suffix: string) => {
    const k = seen(kind, subject).seenKey;
    return k ? { seenKey: `${k}${suffix}` } : {};
  };
  let perShown = false;
  for (const cs of hasPer ? households : []) {
    const own = perAccounts(cs.per_declarant.map((d) => d.profile_id));
    const scope = own.length > 0 ? own : perAccounts(null);
    if (!quietPer(scope)) continue;
    const remaining = cs.mutualized && cs.pool_remaining != null
      ? cs.pool_remaining
      : cs.per_declarant.reduce<number | null>((t, d) => (d.remaining == null ? t : (t ?? 0) + d.remaining), null);
    if (remaining == null || remaining <= 0) continue;
    const estimated = cs.per_declarant.some((d) => d.estimated);
    const tmi = tmiOf(cs.household_id);
    // Vue foyer d'un couple en couple : un plafond par personne, nommée.
    const who = households.length > 1 && cs.per_declarant.length === 1
      ? profiles.find((p) => p.id === cs.per_declarant[0].profile_id)?.name
      : undefined;
    perShown = true;
    // Plafond plein à la TMI : une borne haute (une grosse déduction peut faire
    // changer de tranche), d'où « jusqu'à ». Un plafond estimé reste dit : un
    // versement au-delà du vrai plafond n'est pas déduit et reste bloqué.
    const atStake: RichText = tmi ? ["Jusqu'à ", { money: remaining * tmi }, " d'impôt en moins"] : deductible;
    out.push({
      id: `per-remaining:${cs.household_id}`,
      // Une échéance fiscale à trois mois : ambre ; plus tôt dans l'année, info.
      tone: yearEndSoon ? "warn" : "info",
      icon: "fisc",
      title: [who ? `PER ${ofName(who)} : ` : "PER : ", { money: remaining }, ` déductibles avant le ${deadline}`],
      body: estimated ? [...atStake, " · plafond estimé"] : atStake,
      href: "/fiscalite",
      rank: 20,
      ...seenAt("per-remaining", cs.household_id, perSituation()),
    });
  }
  // Plafond non renseigné : on ne l'invente pas, on rappelle l'échéance.
  // Plus rien de déductible quand tous les titulaires d'un PER ont 70 ans.
  const perOwners = [...new Set(data.accounts.filter((a) => a.envelope_type === "per").map((a) => ownerOf(a.id) || self))];
  const perOpen = perOwners.some((o) => !perDeductionClosed(profiles.find((p) => p.id === o)?.birth_year, +year));
  if (hasPer && perOpen && !perShown && yearEndSoon && quietPer(perAccounts(null))) {
    out.push({
      id: "per-deadline",
      tone: "info",
      icon: "fisc",
      title: [`PER : verser avant le ${deadline}`],
      body: commonTmi ? [{ money: 1000 * commonTmi }, " d'impôt en moins pour ", { money: 1000 }, " versés"] : deductible,
      href: "/fiscalite",
      rank: 20,
      ...seenAt("per-deadline", "per", perSituation()),
    });
  }

  // 2 bis · Avis d'impôt reçu (dès le 23 juillet, avis en ligne fin juillet) :
  //     reporter le plafond PER de l'année, pour qui le suit sans l'avoir
  //     de cette année. Vu : revient l'année suivante s'il manque encore.
  const yearNum = +year;
  const birthOf = (id: string) => profiles.find((p) => p.id === id)?.birth_year;
  if (hasPer && today >= `${year}-07-23`) {
    const seenHouseholds = new Set<string>();
    for (const h of data.households) {
      if (seenHouseholds.has(h.id)) continue;
      seenHouseholds.add(h.id);
      const stale = h.declarants.filter(
        (d) => (d.ceiling_mode ?? "disabled") !== "disabled" && !ceilingOfYear(d, yearNum) && !perDeductionClosed(birthOf(d.profile_id), yearNum),
      );
      if (stale.length === 0) continue;
      const names = stale.map((d) => profiles.find((p) => p.id === d.profile_id)?.name).filter((n): n is string => !!n);
      out.push({
        id: `per-notice:${h.id}`,
        tone: "warn",
        icon: "fisc",
        title: ["Avis d'impôt : reporter le plafond PER"],
        body: h.declarants.length > 1 && names.length ? [listFr(names)] : [],
        href: foyerFieldPath("plafond", stale[0].profile_id),
        rank: 25,
        ...seenAt("per-notice", h.id, `#${year}`),
      });
    }
  }

  // 2 ter (lot B) · En décembre : les moins-values latentes des comptes-titres,
  //     imputables sur les plus-values de l'année (ou reportées dix ans).
  // Une moins-value s'impute dans son foyer fiscal : en couple, chacun le sien.
  for (const lossInsight of ctoLossInsights(data, today, profiles)) {
    out.push({ ...lossInsight, rank: 26, ...seen(`cto-latent-loss-${year}`, lossInsight.accountId) });
  }

  // 3 · (retiré le 03/12/2026) Les soldes anciens : « Faire le point » s'en
  //     charge, avec son compteur et sa carte sur l'accueil.

  // 4 · Plafond cumulé PEA + PEA-PME, par titulaire, dès qu'un PEA-PME existe.
  const peaLike = data.envelope_summaries.filter((e) => e.envelope_type === "pea" || e.envelope_type === "pea_pme");
  const owners = [...new Set(peaLike.filter((e) => e.envelope_type === "pea_pme").map((e) => ownerOf(e.account_id)))];
  for (const owner of owners) {
    const mine = peaLike.filter((e) => ownerOf(e.account_id) === owner);
    const used = mine.reduce((t, e) => t + e.basis_amount, 0);
    const pct = (used / PEA_PME_COMBINED_CEILING) * 100;
    if (pct < NEAR_FULL_PCT) continue;
    const who = owner ? profiles.find((p) => p.id === owner)?.name : undefined;
    const holder = owner || self;
    out.push({
      id: `pea-pme:${owner || "self"}`,
      tone: pct >= 100 ? "warn" : "info",
      icon: "layers",
      title: [`PEA + PEA-PME${who ? ` ${ofName(who)}` : ""} : ${pct >= 100 ? "plafond commun atteint" : `${fmtPct(Math.floor(pct), { decimals: 0 })} du plafond commun`}`],
      // « versés » : ce plafond porte sur les versements, pas sur le solde.
      body: [{ money: used }, " versés sur ", { money: PEA_PME_COMBINED_CEILING }],
      href: "/fiscalite",
      rank: 35,
      // Le niveau dans la clé : vu à 92 %, l'alerte revient une fois plein.
      ...(holder ? { seenKey: `pea-pme:${holder}#${pct >= 100 ? "full" : "near"}` } : {}),
    });
  }

  // 5 · Échéances fiscales : PEA 5 ans, assurance-vie 8 ans — dans les 3 mois
  //     (information) ou atteintes il y a moins de trois mois (« ok »). La date
  //     va dans le titre ; une date passée ne change plus rien : retirée.
  for (const m of data.maturities) {
    if (!m.maturity_date) continue;
    const label = name(m.account_id, m.envelope_type === "pea" ? "PEA" : "Assurance-vie");
    const yrs = m.maturity_years;
    const av = m.envelope_type === "assurance_vie";
    const pea = m.envelope_type === "pea" || m.envelope_type === "pea_pme";
    // L'abattement AV est celui du foyer fiscal du titulaire (9 200 € en couple).
    const allowance = avAllowanceOf(data.households, ownerOf(m.account_id) || opts.profileId);
    if (!m.matured && m.months_remaining != null && m.months_remaining <= 3) {
      out.push({
        id: `maturity-soon:${m.account_id}`,
        tone: "info",
        icon: "clock",
        title: [`${label} : ${yrs} ans le ${fmtSince(m.maturity_date)}`],
        body: av
          ? ["Puis abattement de ", { money: allowance }, "/an sur les gains"]
          : pea ? ["Puis gains exonérés d'impôt sur le revenu"] : [],
        href: acctHref(m.account_id),
        rank: 50,
        ...seen("maturity-soon", m.account_id),
      });
    } else if (m.matured && daysBetween(m.maturity_date, today) <= RECENT_MATURITY_DAYS && m.maturity_date <= today) {
      out.push({
        id: `maturity-done:${m.account_id}`,
        tone: "ok",
        icon: "check",
        title: [`${label} : ${yrs} ans atteints`],
        body: av
          ? ["Abattement de ", { money: allowance }, "/an sur les gains"]
          : pea ? ["Gains exonérés d'impôt sur le revenu"] : [],
        href: acctHref(m.account_id),
        rank: 70,
        ...seen("maturity-done", m.account_id),
      });
    }
  }

  // 6 · Livret presque plein (≥ 90 %) et plein dans les 3 mois au rythme des
  //     versements : la marge et la date de remplissage. Sans rythme : rien.
  const paced = withPlans(data.projection, data.plans ?? [], today, data.positions).projection;
  // Comparé à l'arrondi affiché : 89,999 % se lit « 90 % » partout ailleurs.
  for (const e of capped.filter((x) => Math.round(x.pct) >= NEAR_FULL_PCT && x.pct < 100 && x.basis === "balance")) {
    // Le plafond se lit sur le solde : versements ET intérêts le remplissent. Même
    // rythme que la fiche du compte : ses plans actifs, sinon le rythme moyen.
    const proj = paced?.per_account.find((p) => p.account_id === e.account_id);
    const pace = proj ? proj.monthly_avg_contribution + Math.max(0, proj.monthly_avg_gain ?? 0) : 0;
    if (!(pace > 0) || Math.ceil(e.remaining / pace) > 3) continue;
    const body: RichText = ["Reste ", { money: e.remaining }, ` · plein vers ${monthLabel(addMonths(today, Math.ceil(e.remaining / pace)))}`];
    out.push({
      id: `ceiling-near:${e.account_id}`,
      tone: "info",
      icon: "layers",
      title: [`${name(e.account_id, e.label)} rempli à ${fmtPct(Math.min(99, Math.round(e.pct)), { decimals: 0 })}`],
      body,
      href: acctHref(e.account_id),
      rank: 60,
      ...seen("ceiling-near", e.account_id),
    });
  }

  // 7 · Assurance-vie de plus de 8 ans, dès le 1er octobre : le rachat qui
  //     tient dans l'abattement de l'année. Une situation : « vu » par année.
  if (today >= `${year}-10-01`) {
    for (const a of data.accounts.filter((x) => x.envelope_type === "assurance_vie")) {
      const amount = taxFreeWithdrawal(
        { ...data, portfolios: data.portfolios ?? {} },
        a.id,
        (id) => ownerOf(id) || self,
        year,
      );
      if (amount == null) continue;
      out.push({
        id: `av-allowance:${a.id}`,
        tone: "info",
        icon: "clock",
        title: [`${name(a.id, a.label)} : rachat sans impôt avant le ${deadline}`],
        body: ["Jusqu'à ", { money: amount }, " · estimé"],
        href: acctHref(a.id),
        rank: 45,
        ...seenYear("av-allowance", a.id, year),
      });
    }
  }

  // 8 · À compléter : ce qui manque au calcul fiscal. Une seule alerte « N infos
  //     à compléter » qui ouvre la liste ; une seule info garde son alerte et
  //     ouvre le champ. Vue, elle ne revient que pour une info qui manque en plus.
  const todos: { id: string; title: RichText; href: string; body: RichText; rank: number }[] = [];
  const valueOf = (id: string) =>
    data.projection?.per_account.find((p) => p.account_id === id)?.current_balance ?? byId.get(id)?.initial_balance ?? 0;
  for (const a of data.accounts) {
    if (!versedUnknown(a, data.entries, valueOf(a.id))) continue;
    todos.push({
      id: `todo-versed:${a.id}`,
      title: [`${name(a.id, a.label)} : total versé à compléter`],
      body: [],
      href: accountPath(a.id, { action: "modifier", champ: "verse" }),
      rank: 40,
    });
  }
  // Revenus du foyer : sans eux, ni TMI ni impôt évité, ni impôt de sortie du PER.
  const exits = exitTaxes(
    { ...data, portfolios: data.portfolios ?? {} },
    (id) => ownerOf(id) || self,
  );
  const tmiMissing = [...exits.values()].some((e) => !e.estimated && e.reason === "tmi");
  const incomplete = [...new Map(data.tax_savings.map((t) => [t.household_id, t])).values()].filter((t) => !t.complete);
  if (tmiMissing || (hasPer && incomplete.length > 0)) {
    todos.push({ id: "todo-income", title: ["Foyer fiscal : revenus à compléter"], body: ["TMI inconnue"], href: foyerFieldPath("revenus"), rank: 41 });
  }
  // Date d'ouverture : PEA, PEA-PME, assurance-vie (échéances), PEE (blocage).
  const undated = new Set(data.maturities.filter((m) => m.needs_opening_date).map((m) => m.account_id));
  for (const a of data.accounts) {
    const pee = a.envelope_type === "pee" && !a.opening_date;
    if (!undated.has(a.id) && !pee) continue;
    todos.push({
      id: `todo-opening:${a.id}`,
      title: [`${name(a.id, a.label)} : ${pee ? "date d'adhésion" : "date d'ouverture"} à compléter`],
      body: [],
      href: accountPath(a.id, { action: "modifier", champ: "ouverture" }),
      rank: 42,
    });
  }
  // Une clé par info et par personne (« todo:sam:opening:pea »), la même en vue
  // perso et en foyer : le groupe est vu quand chacune l'est.
  const todoKeyOf = (id: string) => {
    const [kind, subject = "foyer"] = id.replace(/^todo-/, "").split(/:(.*)/s);
    const owner = ownerOf(subject) || self;
    const local = ownerOf(subject) ? subject.slice(subject.indexOf(":") + 1) : subject;
    return owner ? `todo:${owner}:${kind}:${local}` : undefined;
  };
  const todoKeys = todos.map((x) => todoKeyOf(x.id)).filter((k): k is string => k != null);
  if (todos.length === 1) {
    out.push({ ...todos[0], tone: "warn", icon: "pencil", ...(todoKeys[0] ? { seenKey: todoKeys[0] } : {}) });
  } else if (todos.length > 1) {
    out.push({
      id: "todo",
      tone: "warn",
      icon: "pencil",
      title: [`${todos.length} infos à compléter`],
      body: [],
      href: TODO_HREF,
      rank: 40,
      items: todos.map(({ id, title, href }) => ({ id, title, href })),
      ...(todoKeys.length === todos.length ? { seenKeys: todoKeys } : {}),
    });
  }

  // Projets : ce qui manque (l'argent déclaré a baissé), jusqu'à ce que ce
  // soit réglé ; en vue perso, seulement la personne affichée.
  if (opts.projects) {
    const foyer = data.accounts.some((a) => ownerOf(a.id) !== "");
    for (const [pid, s] of Object.entries(opts.projects.people)) {
      if (!foyer && pid !== self) continue;
      const who = profiles.find((p) => p.id === pid);
      const short = (key: string, title: string, missing: number, body: string) =>
        out.push({
          id: `projects-short:${pid}:${key}`, tone: "warn", icon: "alert", title: [`${title} : il manque `, { money: missing }],
          body: [body], href: "/objectifs", rank: 15,
          // Vue, elle ne revient qu'une fois le manque comblé puis revenu : le
          // montant bouge chaque jour avec les cours (comptes à lignes).
          ...seen("projects-short", `${pid}:${key}`),
        });
      if (s.shortfall.livrets >= 1) short("livrets", foyer && who ? `Livrets ${ofName(who.name)}` : "Livrets", s.shortfall.livrets, "Réserve et projets");
      for (const [acc, missing] of Object.entries(s.shortfall.byAccount)) {
        if (missing < 1) continue;
        const id = foyer ? `${pid}:${acc}` : acc;
        short(acc, name(id, acc), missing, "Projets");
      }
    }
    for (const l of opts.projects.projects.filter((x) => x.due)) {
      // Immobilier ou épinglé : « C'est fait ? » est sur la page du projet.
      const engine = kindOf(l.project) !== "other" || l.pinned;
      out.push({
        id: `project-due:${l.key}`, tone: "info", icon: "check", title: [`${l.project.label} : c'est fait ?`],
        body: l.project.amount === null ? [{ money: l.saved }] : [{ money: l.saved }, " / ", { money: l.project.amount }],
        href: engine ? `/objectifs/projet/${l.profileId}/${l.project.id}` : "/objectifs", rank: 15,
        ...seen("project-due", l.key),
      });
    }
  }

  // Projet épinglé ou Immobilier : le plan ne tient pas à sa date. Vu, il ne
  // revient qu'une fois réglé puis revenu (le montant bouge chaque jour).
  for (const l of opts.projects?.projects ?? []) {
    // Spec §5.9 : un projet Immobilier ou épinglé seulement (pas un Patrimoine qui mesure sans prendre).
    if (kindOf(l.project) !== "property" && !l.pinned) continue;
    const head = opts.plans?.[l.key]?.head;
    if (!head || head.kind !== "gap" || !(head.value < 0)) continue;
    out.push({
      id: `project-gap:${l.key}`, tone: "warn", icon: "alert", title: [`${l.project.label} : il manque `, { money: -head.value }],
      body: [], href: `/objectifs/projet/${l.profileId}/${l.project.id}`, rank: 15,
      ...seen("project-gap", l.key),
    });
  }

  // Marchés : un seuil atteint. Vu, il revient si le seuil change, ou une fois
  // repassé de l'autre côté (la clé est oubliée quand l'alerte n'est plus atteinte).
  for (const a of opts.market?.alerts ?? []) {
    const price = opts.market!.prices[a.ticker];
    if (price == null || !alertHit(a, price)) continue;
    out.push({
      id: `price-alert:${a.profileId}:${a.ticker}`,
      tone: "warn",
      icon: "alert",
      title: [`${a.label} ${a.direction === "below" ? "sous" : "au-dessus de"} `, { money: a.price, decimals: 2, ...(a.currency ? { currency: a.currency } : {}) }],
      body: [
        { money: price, decimals: 2, ...(a.currency ? { currency: a.currency } : {}) },
        ` · ${fmtPct(((price - a.price) / a.price) * 100, { signed: true, decimals: 1 })}`,
      ],
      href: `/marches/${encodeURIComponent(a.ticker)}`,
      rank: 12,
      seenKey: `price-alert:${a.profileId}:${a.ticker}#${a.direction}${a.price}`,
    });
  }

  const sorted = out.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone] || a.rank - b.rank);
  return (opts.limit ? sorted.slice(0, opts.limit) : sorted).map(({ rank: _rank, ...i }) => i);
}

/** Décembre : « −X € latents imputables » sur les CTO, et le réalisé de
 *  l'année, par foyer fiscal (un seul, sauf un couple en couple en vue foyer :
 *  la personne est alors nommée). */
function ctoLossInsights(
  data: Data, today: string, profiles: Pick<Profile, "id" | "name">[],
): (Omit<Ranked, "rank"> & { accountId: string })[] {
  if (today.slice(5, 7) !== "12" || !data.portfolios) return [];
  const year = today.slice(0, 4);
  const groups = taxGroups(data.accounts.filter((a) => a.envelope_type === "cto"), data.households);
  const out: (Omit<Ranked, "rank"> & { accountId: string })[] = [];
  for (const g of groups) {
    const latent = ctoLatentLosses(g.accounts, data.portfolios);
    if (latent < 1) continue;
    const realized = [...realizedByAccount(g.accounts, data.operations ?? [], year, data.positions).values()];
    const net = realized.reduce((t, r) => t + r.gains - r.losses, 0);
    // Le CTO le plus en perte : la cible du lien.
    const worst = g.accounts
      .map((a) => ({ id: a.id, loss: ctoLatentLosses([a], data.portfolios!) }))
      .sort((a, b) => b.loss - a.loss)[0];
    const who = groups.length > 1 ? profiles.find((p) => p.id === g.profileIds[0])?.name : undefined;
    out.push({
      id: groups.length > 1 ? `cto-latent-loss:${year}:${g.id}` : `cto-latent-loss:${year}`,
      tone: "info",
      icon: "fisc",
      title: [...(who ? [`${who} : `] : []), { money: -latent, signed: true }, " latents imputables"],
      body: [`Réalisé ${year} : `, { money: net, signed: true }],
      href: acctHref(worst.id),
      accountId: worst.id,
    });
  }
  return out;
}

/** Profil titulaire d'une clé de « vu » (« ceiling-full:eva:livret-a » → « eva »). */
export function seenKeyOwner(key: string): string {
  return key.slice(key.indexOf(":") + 1).split(/[:#]/)[0];
}

/** Sans les alertes de situation déjà vues ; les actions attendues restent. */
export function unseenInsights(items: Insight[], seen: ReadonlySet<string>): Insight[] {
  if (seen.size === 0) return items;
  return items.filter((i) => !(i.seenKey && seen.has(i.seenKey)) && !(i.seenKeys?.length && i.seenKeys.every((k) => seen.has(k))));
}

/**
 * Clés vues dont la situation a pris fin : leur titulaire est chargé et
 * l'alerte n'est plus calculée (livret vidé, échéance passée). À oublier :
 * si la situation revient, l'alerte se signale à nouveau. `items` = la liste
 * complète, sans limite.
 */
export function endedSeenKeys(seen: Iterable<string>, items: Insight[], loadedProfiles: readonly string[]): string[] {
  const live = new Set(items.flatMap((i) => [i.seenKey, ...(i.seenKeys ?? [])]).filter(Boolean));
  const loaded = new Set(loadedProfiles);
  // Le rappel PER porte son trimestre : il expire seul. Une vue qui le cache
  // (le versement de l'autre en foyer) ne doit pas oublier qu'il a été vu.
  const dated = (k: string) => k.startsWith("per-remaining:") || k.startsWith("per-deadline:");
  return [...seen].filter((k) => !live.has(k) && !dated(k) && loaded.has(seenKeyOwner(k)));
}

/** Les plafonds d'un compte, pour une jauge (helper partagé avec les pages). */
export function envelopeFor(data: Pick<DashboardData, "envelope_summaries">, accountId: string): EnvelopeSummary | undefined {
  return data.envelope_summaries.find((e) => e.account_id === accountId);
}
