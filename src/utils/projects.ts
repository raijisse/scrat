import type { Account, Entry, EnvelopeSummary, Household, MaturityStatus, Portfolio, Projection, TaxSaving } from "../types";
import { lastCash } from "./cash";
import {
  AV_IR_RATE, AV_MATURE_IR_RATE, AV_SOCIAL_RATE, PFU_RATE, SOCIAL_RATE, avAllowanceOf, exitTaxes, isCryptoAccount,
} from "./exitTax";
import { regulatedRate } from "./livrets";

/**
 * Les projets : une somme à sortir à une date. Pour chacun, Scrat dit si
 * l'argent sera là, net d'impôt, d'où le prendre au moindre impôt, et qui
 * paie combien dans le couple. Fonctions pures.
 *
 * Chaque compte est projeté mois par mois jusqu'au projet : livrets à leur
 * taux réglementé et sous leur plafond, le reste au rendement supposé de son
 * titulaire (ou au rythme des 12 derniers mois), versements compris. Le jour
 * du projet, on retire d'abord ce qui ne coûte rien (livrets, au-delà de la
 * réserve), puis l'enveloppe la moins taxée par euro retiré (quote-part de
 * gain × taux, utils/exitTax.ts). Les échéances (PEA 5 ans, assurance-vie
 * 8 ans, PEE) sont celles de la date du projet. Ne sont pas comptés : le PER
 * (bloqué jusqu'à la retraite ; le déblocage pour la résidence principale
 * est laissé de côté), un PEA de moins de 5 ans (le retrait le fermerait),
 * un PEE avant ses 5 ans, un PEL, un versé inconnu. Les projets passent dans
 * l'ordre des dates : chacun puise dans ce que les précédents ont laissé.
 *
 * Limites connues : l'abattement de l'assurance-vie de plus de 8 ans est
 * celui de l'année, sans le seuil des 150 000 € de primes ; le PEE est
 * bloqué 5 ans par versement, Scrat n'en connaît que la date d'adhésion.
 */

export type ProjectsData = {
  accounts: Account[];
  entries: Entry[];
  portfolios: Record<string, Portfolio>;
  /** Projection du serveur, plans actifs à la place du rythme moyen (withPlans). */
  projection: Projection | null;
  maturities: MaturityStatus[];
  envelope_summaries: EnvelopeSummary[];
  households: Household[];
  tax_savings: TaxSaving[];
};

/** Un projet, et le profil qui le porte (en foyer : celui de l'id préfixé). */
export interface ProjectInput {
  id: string;
  label: string;
  amount: number;
  /** « AAAA-MM ». */
  month: string;
  shared: boolean;
  keeps_value: boolean;
  owner: string;
}

export interface ProjectsOptions {
  /** « AAAA-MM-JJ ». */
  today: string;
  /** Les personnes dont les comptes paient (une seule en vue profil). */
  members: string[];
  /** Titulaire d'un compte (id de profil). */
  ownerOf: (accountId: string) => string;
  /** Réserve de précaution de chacun : jamais touchée. */
  reserves: Record<string, number>;
  /** Rendement annuel supposé de chacun ; null = rythme des 12 derniers mois. */
  rateOf: (owner: string) => number | null;
  /** Longueur de la courbe (mois) ; par défaut, jusqu'au dernier projet. */
  horizonMonths?: number;
}

export interface Excluded {
  accountId: string;
  owner: string;
  label: string;
  value: number;
  /** « retraite », « 5 ans le 1er juin 2027 », « versé à renseigner »… */
  reason: string;
}

export interface Available {
  /** Net d'impôt, réserve déduite. */
  total: number;
  livrets: number;
  placements: number;
  /** Réserve effectivement gardée sur les livrets. */
  reserve: number;
  /** Valeur des comptes non comptés. */
  blocked: number;
  byOwner: Record<string, number>;
  excluded: Excluded[];
}

export interface PlanLine {
  accountId: string;
  owner: string;
  label: string;
  /** Retiré du compte, impôt compris. */
  gross: number;
  tax: number;
}

export interface ProjectPlan {
  project: ProjectInput;
  /** Déjà passé : rien à calculer. */
  past: boolean;
  /** Ce qui est à sortir : le montant, ou sa moitié en vue profil pour un projet commun. */
  due: number;
  lines: PlanLine[];
  tax: number;
  /** Ce qui manque, net (0 : couvert). */
  short: number;
  /** Ce que chacun met, net. */
  shares: { owner: string; net: number }[];
  /** Ce qui resterait disponible, net, chez ceux qui paient. */
  margin: number;
  /** S'il manque : versement mensuel de plus qui le comble, arrondi aux 10 € du dessus. */
  effort: number | null;
  excluded: Excluded[];
}

export interface ProjectsModel {
  plans: ProjectPlan[];
  /** Effet des projets sur le patrimoine, mois par mois (k = 0 : aujourd'hui). */
  delta: number[];
  /** Le même, par personne (sa part de chaque projet). */
  deltaByOwner: Record<string, number[]>;
  /** Les projets dans l'horizon de la courbe. */
  markers: { k: number; label: string }[];
}

type Kind = "cash" | "pea" | "av" | "cto" | "crypto" | "pee" | "per" | "other";

interface Pot {
  accountId: string;
  owner: string;
  label: string;
  kind: Kind;
  /** Valeur et versé (base du gain) ; versé null : inconnu. */
  v: number;
  w: number | null;
  monthly: number;
  /** Taux annuel composé ; null : pente linéaire `linear` par mois. */
  rate: number | null;
  linear: number;
  cap: number | null;
  /** Mois à partir duquel le compte a ses 5 ou 8 ans ; null : date inconnue. */
  maturesAt: number | null;
  maturesOn: string | null;
}

const LONG_MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const longDate = (iso: string) => {
  const d = +iso.slice(8, 10);
  return `${d === 1 ? "1er" : d} ${LONG_MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
};

/** « 2027-03 » ou « 2027-03-15 » → index de mois (année × 12 + mois − 1). */
export const monthIndex = (iso: string) => +iso.slice(0, 4) * 12 + (+iso.slice(5, 7) - 1);

const addYears = (iso: string, n: number) => `${+iso.slice(0, 4) + n}${iso.slice(4)}`;

function kindOf(a: Account): Kind {
  if (isCryptoAccount(a)) return "crypto";
  switch (a.envelope_type) {
    case "livret_a":
    case "ldds":
    case "lep":
      return "cash";
    case "pea":
    case "pea_pme":
      return "pea";
    case "assurance_vie":
      return "av";
    case "cto":
      return "cto";
    case "per":
      return "per";
    case "pee":
      return "pee";
    default:
      // PEL et comptes « autre » : non estimés, comme dans Fiscalité.
      return "other";
  }
}

function buildPots(data: ProjectsData, opts: ProjectsOptions): Pot[] {
  const rows = data.projection?.per_account ?? [];
  const estimates = exitTaxes(data, opts.ownerOf);
  return data.accounts
    .filter((a) => opts.members.includes(opts.ownerOf(a.id)))
    .map((a) => {
      const row = rows.find((r) => r.account_id === a.id);
      const v = row?.current_balance ?? lastCash(a.id, data.entries, data.accounts) + (data.portfolios[a.id]?.total_value ?? 0);
      const kind = kindOf(a);
      const owner = opts.ownerOf(a.id);
      const est = estimates.get(a.id);
      const w = kind === "cash" ? v : est?.estimated ? v - est.gain : null;
      const regulated = kind === "cash" ? regulatedRate(a.envelope_type, opts.today)?.rate ?? null : null;
      const cap = kind === "cash" ? data.envelope_summaries.find((s) => s.account_id === a.id)?.plafond ?? null : null;
      let maturesAt: number | null = null;
      let maturesOn: string | null = null;
      if (kind === "pea" || kind === "av") {
        const m = data.maturities.find((x) => x.account_id === a.id);
        if (m?.matured) maturesAt = -Infinity;
        else if (m?.maturity_date && !m.needs_opening_date) {
          maturesAt = monthIndex(m.maturity_date);
          maturesOn = m.maturity_date;
        }
      } else if (kind === "pee" && a.opening_date) {
        maturesOn = addYears(a.opening_date, 5);
        maturesAt = monthIndex(maturesOn);
      }
      return {
        accountId: a.id, owner, label: a.label, kind, v, w,
        monthly: row?.monthly_avg_contribution ?? 0,
        rate: kind === "cash" ? regulated : opts.rateOf(owner),
        linear: row?.monthly_avg_gain ?? 0,
        cap: cap && cap > 0 ? cap : null,
        maturesAt, maturesOn,
      };
    });
}

/** Un mois de plus : intérêts ou rendement, puis versements (un livret plein n'en reçoit plus). */
function step(p: Pot) {
  if (p.kind === "cash") {
    p.v = p.rate != null ? p.v * (1 + p.rate) ** (1 / 12) : p.v + p.linear;
    const dep = p.cap != null ? Math.min(p.monthly, Math.max(0, p.cap - p.v)) : p.monthly;
    p.v = Math.max(0, p.v + dep);
    p.w = p.v;
    return;
  }
  p.v = p.rate != null ? p.v * (1 + p.rate) ** (1 / 12) + p.monthly : p.v + p.monthly + p.linear;
  if (p.w != null && p.monthly > 0) p.w += p.monthly;
  p.v = Math.max(0, p.v);
}

const matured = (p: Pot, t: number) => p.maturesAt != null && t >= p.maturesAt;
const gainShare = (p: Pot) => (p.v > 0 && p.w != null ? Math.max(0, p.v - p.w) / p.v : 0);

/** Pourquoi un compte ne compte pas au mois `t` ; null : il compte. */
function exclusion(p: Pot, t: number): string | null {
  if (p.kind === "per") return "retraite";
  if (p.kind === "other") return "non estimé";
  if (p.w == null) return "versé à renseigner";
  if (p.kind === "pea" && !matured(p, t)) return p.maturesOn ? `5 ans le ${longDate(p.maturesOn)}` : "date d'ouverture à renseigner";
  if (p.kind === "pee" && !matured(p, t)) return p.maturesOn ? `libre le ${longDate(p.maturesOn)}` : "date d'adhésion à renseigner";
  return null;
}

/** Coût d'un euro retiré (hors abattement de l'assurance-vie de plus de 8 ans). */
function costOf(p: Pot, t: number): number {
  const share = gainShare(p);
  switch (p.kind) {
    case "cash":
      return 0;
    case "cto":
    case "crypto":
      return share * PFU_RATE;
    case "pea":
    case "pee":
      return share * SOCIAL_RATE;
    case "av":
      return matured(p, t) ? share * AV_SOCIAL_RATE : share * (AV_IR_RATE + AV_SOCIAL_RATE);
    default:
      return 0;
  }
}

/** Abattement d'assurance-vie qui reste à chacun, par année civile. */
type Allowances = Map<string, number>;

/**
 * Retire de `p` de quoi obtenir `net` (au plus `room` brut). Assurance-vie de
 * plus de 8 ans : la part de gain sous l'abattement ne paie que les
 * prélèvements sociaux, au-delà 7,5 % de plus.
 */
function take(p: Pot, net: number, room: number, t: number, allowances: Allowances, allowanceOf: (owner: string) => number): { gross: number; tax: number } {
  const share = gainShare(p);
  const segments: { cost: number; max: number }[] = [];
  if (p.kind === "av" && matured(p, t) && share > 0) {
    const key = `${p.owner}|${Math.floor(t / 12)}`;
    const left = allowances.get(key) ?? allowanceOf(p.owner);
    segments.push({ cost: share * AV_SOCIAL_RATE, max: left / share });
    segments.push({ cost: share * (AV_SOCIAL_RATE + AV_MATURE_IR_RATE), max: Infinity });
  } else {
    segments.push({ cost: costOf(p, t), max: Infinity });
  }
  let gross = 0;
  let tax = 0;
  let need = net;
  let capLeft = room;
  for (const s of segments) {
    if (need <= 1e-9 || capLeft <= 1e-9) break;
    const g = Math.min(capLeft, s.max, need / (1 - s.cost));
    gross += g;
    tax += g * s.cost;
    need -= g * (1 - s.cost);
    capLeft -= g;
  }
  if (p.kind === "av" && matured(p, t) && share > 0) {
    const key = `${p.owner}|${Math.floor(t / 12)}`;
    const left = allowances.get(key) ?? allowanceOf(p.owner);
    allowances.set(key, Math.max(0, left - gross * share));
  }
  return { gross, tax };
}

function withdraw(p: Pot, gross: number) {
  if (p.v <= 0) return;
  const ratio = Math.min(1, gross / p.v);
  if (p.w != null) p.w -= p.w * ratio;
  p.v = Math.max(0, p.v - gross);
}

/** Réserve gardée sur les livrets de la personne, du meilleur taux au moins bon. */
function reserveKept(pots: Pot[], owner: string, reserve: number): Map<Pot, number> {
  const kept = new Map<Pot, number>();
  let left = Math.max(0, reserve);
  for (const p of pots.filter((x) => x.owner === owner && x.kind === "cash").sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0))) {
    const k = Math.min(left, p.v);
    kept.set(p, k);
    left -= k;
  }
  return kept;
}

interface Ctx {
  pots: Pot[];
  opts: ProjectsOptions;
  allowances: Allowances;
  allowanceOf: (owner: string) => number;
}

/** Ce qui sortirait, net, de chaque compte disponible de la personne. */
function netAvailable(ctx: Ctx, owner: string, t: number): number {
  const kept = reserveKept(ctx.pots, owner, ctx.opts.reserves[owner] ?? 0);
  let total = 0;
  for (const p of ctx.pots) {
    if (p.owner !== owner || exclusion(p, t) != null) continue;
    const room = p.v - (kept.get(p) ?? 0);
    if (room <= 0) continue;
    const { gross, tax } = take(p, Infinity, room, t, new Map(ctx.allowances), ctx.allowanceOf);
    total += gross - tax;
  }
  return total;
}

/** Une personne paie `need` (net) ; rend ce qui manque. */
function pay(ctx: Ctx, owner: string, need: number, t: number, lines: PlanLine[]): number {
  const kept = reserveKept(ctx.pots, owner, ctx.opts.reserves[owner] ?? 0);
  const candidates = ctx.pots
    .filter((p) => p.owner === owner && exclusion(p, t) == null && p.v - (kept.get(p) ?? 0) > 0.005)
    .sort((a, b) => costOf(a, t) - costOf(b, t) || (a.rate ?? 0) - (b.rate ?? 0));
  let left = need;
  for (const p of candidates) {
    if (left <= 0.005) break;
    const room = p.v - (kept.get(p) ?? 0);
    const { gross, tax } = take(p, left, room, t, ctx.allowances, ctx.allowanceOf);
    if (gross <= 0) continue;
    withdraw(p, gross);
    left -= gross - tax;
    const line = lines.find((l) => l.accountId === p.accountId);
    if (line) {
      line.gross += gross;
      line.tax += tax;
    } else lines.push({ accountId: p.accountId, owner, label: p.label, gross, tax });
  }
  return Math.max(0, left);
}

function runProject(ctx: Ctx, project: ProjectInput, t: number, t0: number): ProjectPlan {
  const members = ctx.opts.members;
  const payers = project.shared ? members : [project.owner];
  const due = project.shared && members.length === 1 ? project.amount / 2 : project.amount;
  const lines: PlanLine[] = [];
  const target = due / payers.length;
  const paid = new Map<string, number>();
  let pending = 0;
  for (const owner of payers) {
    const short = pay(ctx, owner, target, t, lines);
    paid.set(owner, target - short);
    pending += short;
  }
  // Ce qui manque à l'un passe à l'autre.
  for (const owner of payers) {
    if (pending <= 0.005) break;
    const before = pending;
    pending = pay(ctx, owner, pending, t, lines);
    paid.set(owner, (paid.get(owner) ?? 0) + before - pending);
  }
  const short = pending > 0.005 ? pending : 0;
  const months = Math.max(1, t - t0);
  return {
    project,
    past: false,
    due,
    lines,
    tax: lines.reduce((s, l) => s + l.tax, 0),
    short,
    shares: payers.map((owner) => ({ owner, net: paid.get(owner) ?? 0 })),
    margin: payers.reduce((s, owner) => s + netAvailable(ctx, owner, t), 0),
    effort: short > 0 ? Math.ceil(short / months / 10) * 10 : null,
    excluded: ctx.pots
      .filter((p) => payers.includes(p.owner) && p.v > 0.5)
      .flatMap((p) => {
        const reason = exclusion(p, t);
        return reason ? [{ accountId: p.accountId, owner: p.owner, label: p.label, value: p.v, reason }] : [];
      }),
  };
}

function context(data: ProjectsData, opts: ProjectsOptions): Ctx {
  return {
    pots: buildPots(data, opts),
    opts,
    allowances: new Map(),
    allowanceOf: (owner) => avAllowanceOf(data.households, owner),
  };
}

/** Disponible aujourd'hui, net d'impôt, réserve gardée ; et ce qui ne compte pas. */
export function availableNow(data: ProjectsData, opts: ProjectsOptions): Available {
  const ctx = context(data, opts);
  const t = monthIndex(opts.today);
  const out: Available = { total: 0, livrets: 0, placements: 0, reserve: 0, blocked: 0, byOwner: {}, excluded: [] };
  for (const owner of opts.members) {
    const kept = reserveKept(ctx.pots, owner, opts.reserves[owner] ?? 0);
    let mine = 0;
    for (const p of ctx.pots.filter((x) => x.owner === owner)) {
      const reason = exclusion(p, t);
      if (reason) {
        if (p.v > 0.5) {
          out.blocked += p.v;
          out.excluded.push({ accountId: p.accountId, owner, label: p.label, value: p.v, reason });
        }
        continue;
      }
      const keep = kept.get(p) ?? 0;
      out.reserve += keep;
      const room = p.v - keep;
      if (room <= 0) continue;
      const { gross, tax } = take(p, Infinity, room, t, new Map(), ctx.allowanceOf);
      const net = gross - tax;
      if (p.kind === "cash") out.livrets += net;
      else out.placements += net;
      mine += net;
    }
    out.byOwner[owner] = mine;
  }
  out.total = out.livrets + out.placements;
  return out;
}

const totalValue = (pots: Pot[], owner?: string) => pots.reduce((s, p) => (owner == null || p.owner === owner ? s + p.v : s), 0);

/**
 * Chaque projet à sa date, dans l'ordre : de quoi le payer, l'impôt, ce qui
 * manque ; et l'effet de tous sur le patrimoine, mois par mois (ce qui sort,
 * le rendement perdu ; un projet gardé, un apport, revient en bien).
 */
export function projectPlans(data: ProjectsData, projects: ProjectInput[], opts: ProjectsOptions): ProjectsModel {
  const t0 = monthIndex(opts.today);
  const sorted = [...projects].sort((a, b) => monthIndex(a.month) - monthIndex(b.month));
  const last = sorted.reduce((m, p) => Math.max(m, monthIndex(p.month) - t0), 0);
  const horizon = opts.horizonMonths ?? last;
  const span = Math.max(horizon, last);

  const withCtx = context(data, opts);
  const without = buildPots(data, opts);
  const plans: ProjectPlan[] = sorted
    .filter((p) => monthIndex(p.month) < t0)
    .map((project) => ({ project, past: true, due: project.amount, lines: [], tax: 0, short: 0, shares: [], margin: 0, effort: null, excluded: [] }));
  const delta: number[] = [];
  const deltaByOwner: Record<string, number[]> = Object.fromEntries(opts.members.map((m) => [m, []]));
  let kept = 0;
  const keptBy: Record<string, number> = {};
  for (let k = 0; k <= span; k++) {
    const t = t0 + k;
    if (k > 0) {
      withCtx.pots.forEach(step);
      without.forEach(step);
    }
    for (const project of sorted.filter((p) => monthIndex(p.month) === t)) {
      const plan = runProject(withCtx, project, t, t0);
      plans.push(plan);
      if (project.keeps_value) {
        kept += plan.due - plan.short;
        for (const s of plan.shares) keptBy[s.owner] = (keptBy[s.owner] ?? 0) + s.net;
      }
    }
    if (k <= horizon) {
      delta.push(totalValue(withCtx.pots) - totalValue(without) + kept);
      for (const m of opts.members) deltaByOwner[m].push(totalValue(withCtx.pots, m) - totalValue(without, m) + (keptBy[m] ?? 0));
    }
  }
  const markers = sorted
    .map((p) => ({ k: monthIndex(p.month) - t0, label: p.label }))
    .filter((m) => m.k >= 0 && m.k <= horizon);
  return { plans, delta, deltaByOwner, markers };
}
