import type { Account, AssetClass, DashboardData, Property, PropertyUpdate, PropertyUsage } from "../../types";
import type { PatrimoineGroup } from "../shell/routes";
import type { GlyphName } from "../ui";
import { CLASS_LABELS } from "../../utils";
import { decompose } from "../../utils/growth";
import { cashLabel } from "../../utils/cash";
import { currentOf, netOf, propertyCurve } from "../../utils/propertyEquity";
import { normalizeLabel } from "../../utils/mergeProfiles";
import {
  ceilingOf, currentBalanceOf, lastReadingDate, maturityOf, perfViewOf, versedNet,
  type CeilingView, type MaturityView, type PerfView,
} from "../../utils/accountRows";
import { exitTaxes, propertyExitTax, type ExitEstimate } from "../../utils/exitTax";
import { ifiOf } from "../../utils/ifi";

/**
 * Modèle de la page Patrimoine : comptes et biens rangés en groupes (par
 * enveloppe ou par classe d'actifs), filtrés par titulaire, avec pour chaque
 * ligne les faits du tableau dense (solde, variation, rendement, poids,
 * plafond, relevé). Pur : aucune dépendance React.
 */

export interface GroupMeta {
  label: string;
  /** Libellé court (mobile, légende serrée). */
  short: string;
  desc: string;
  glyph: GlyphName;
}

export const GROUP_META: Record<PatrimoineGroup, GroupMeta> = {
  immo: { label: "Immobilier", short: "Immobilier", desc: "", glyph: "house" },
  livrets: { label: "Épargne réglementée", short: "Livrets", desc: "", glyph: "layers" },
  bourse: { label: "Bourse", short: "Bourse", desc: "", glyph: "trend" },
  av: { label: "Assurance-vie", short: "Assurance-vie", desc: "", glyph: "shield" },
  retraite: { label: "Retraite & épargne salariale", short: "Retraite & salariale", desc: "", glyph: "sunset" },
  crypto: { label: "Crypto", short: "Crypto", desc: "", glyph: "btc" },
};

/** Groupe d'un compte (spec §4, AccountGroupCard). Un compte « autre » non
 *  crypto (compte courant…) rejoint l'épargne disponible des livrets. */
export function groupOf(a: Pick<Account, "envelope_type" | "asset_class">): PatrimoineGroup {
  if (a.asset_class === "crypto") return "crypto";
  switch (a.envelope_type) {
    case "pea": case "pea_pme": case "cto": return "bourse";
    case "assurance_vie": return "av";
    case "per": case "pee": return "retraite";
    default: return "livrets";
  }
}

export type PatrimoineData = Pick<
  DashboardData,
  | "accounts" | "entries" | "projection" | "account_history" | "account_returns" | "envelope_summaries"
  | "maturities" | "portfolios" | "properties" | "property_updates" | "net_worth" | "history" | "positions"
  | "households" | "tax_savings" | "loans"
>;

export interface AccountLine {
  kind: "account";
  id: string;
  account: Account;
  /** Titulaire (id de profil). */
  ownerId: string;
  balance: number;
  /** Part du total affiché, en %. */
  weight: number;
  versed: number;
  /** Variation du solde sur la période et versements de la période ; `added` :
   *  compte entré dans le suivi pendant la période. null sans historique. */
  variation: { delta: number; versements: number; added: boolean } | null;
  perf: PerfView;
  ceiling: CeilingView | null;
  maturity: MaturityView | null;
  reading: string | null;
  /** Impôt si retrait total (utils/exitTax.ts) ; null : compte non concerné. */
  exitTax: ExitEstimate | null;
}

export interface PropertyLine {
  kind: "property";
  id: string;
  label: string;
  /** Titulaires et leur quote-part (0–1) dans le périmètre affiché. */
  holders: { profileId: string; share: number }[];
  /** Quote-part totale affichée. */
  share: number;
  value: number;
  crd: number;
  /** Part nette = quote-part × (valeur − capital restant dû). */
  balance: number;
  weight: number;
  variation: { delta: number; added: boolean } | null;
  /** Réestimation depuis la 1re estimation (quote-part × Δ valeur). */
  reval: { gain: number; since: string } | null;
  reading: string | null;
  /** Impôt de plus-value si vendu aujourd'hui (quote-parts affichées) ; null :
   *  résidence principale ou usage inconnu. */
  exitTax: number | null;
  usage: PropertyUsage | null;
}

export type PatrimoineLine = AccountLine | PropertyLine;

export interface Group {
  key: string;
  label: string;
  short: string;
  desc: string;
  glyph: GlyphName;
  total: number;
  /** % du total affiché. */
  share: number;
  lines: PatrimoineLine[];
}

export interface ClassPiece {
  kind: "piece";
  id: string;
  /** Compte ou bien d'origine (lien). */
  targetId: string;
  target: "account" | "property";
  label: string;
  sub: string;
  ownerId: string | null;
  balance: number;
  weight: number;
}

export interface ClassGroup extends Omit<Group, "lines"> {
  lines: ClassPiece[];
}

export interface PatrimoineView {
  total: number;
  accountCount: number;
  propertyCount: number;
  groups: Group[];
  /** Répartition par classe d'actifs (même périmètre, même total). */
  classes: ClassGroup[];
  /** Impôt latent estimé des lignes affichées (comptes et plus-values des biens) ;
   *  null : un versé inconnu (« — »). */
  exitTax: number | null;
  /** IFI estimé des biens affichés, null sous le seuil. */
  ifi: { base: number; tax: number } | null;
}

interface Options {
  /** Titulaire d'un id de compte ou de bien (préfixe en foyer, sinon le profil affiché). */
  ownerOf: (id: string) => string;
  /** « tous » ou un id de profil. */
  qui: string;
  /** Fenêtre de la variation. */
  from: string;
  to: string;
}

function sortedUpdates(updates: PropertyUpdate[], ids: string[]): PropertyUpdate[] {
  return updates.filter((u) => ids.includes(u.property_id)).sort((a, b) => a.date.localeCompare(b.date));
}

/** Biens regroupés par libellé normalisé (un bien commun = une ligne). */
function propertyLines(data: PatrimoineData, o: Options): Omit<PropertyLine, "weight">[] {
  const groups = new Map<string, Property[]>();
  for (const p of data.properties) groups.set(normalizeLabel(p.label), [...(groups.get(normalizeLabel(p.label)) ?? []), p]);
  const out: Omit<PropertyLine, "weight">[] = [];
  for (const members of groups.values()) {
    const ids = members.map((m) => m.id);
    const summary = data.net_worth.properties.find((s) => ids.includes(s.property_id));
    const shown = members.filter((m) => o.qui === "tous" || o.ownerOf(m.id) === o.qui);
    if (shown.length === 0) continue;
    // Une seule série d'estimations : celle du bien de référence (mergeProfiles
    // prend le relevé le plus récent), sinon celle du premier titulaire.
    const refId = summary?.property_id ?? members[0].id;
    const ups = sortedUpdates(data.property_updates, [refId]);
    const { value, crd } = currentOf(data, refId, o.to);
    const share = shown.reduce((t, m) => t + m.share, 0);
    let variation: PropertyLine["variation"] = null;
    // Tenu dès le début de la fenêtre, comme le serveur le tient dès le premier jour de sa courbe :
    // la ligne dit la variation du bien. Pas history[0] : en foyer, la courbe fusionnée démarre au
    // membre le plus tardif, et chaque bien passerait pour ajouté avec toute sa valeur.
    const curve = propertyCurve(data, refId, o.to, o.from);
    const end = curve.at(o.to);
    if (end) {
      const start = curve.at(o.from);
      variation = { delta: share * netOf(end) - (start ? share * netOf(start) : 0), added: !start };
    }
    const first = ups[0];
    const reval = ups.length >= 2 && first && Math.abs(value - first.estimated_value) >= 0.5
      ? { gain: share * (value - first.estimated_value), since: first.date }
      : null;
    const taxes = shown.map((m) => propertyExitTax(m, value, o.to)).filter((t) => t != null);
    out.push({
      kind: "property",
      exitTax: taxes.length ? taxes.reduce((t, x) => t + x.tax, 0) : null,
      usage: members[0].usage ?? null,
      id: o.qui === "tous" ? refId : shown[0].id,
      label: members[0].label,
      holders: shown.map((m) => ({ profileId: o.ownerOf(m.id), share: m.share })),
      share,
      value,
      crd,
      balance: share * (value - crd),
      variation,
      reval,
      reading: ups[ups.length - 1]?.date ?? null,
    });
  }
  return out;
}

/** Classe d'actifs de la part « espèces » d'un compte (miroir d'allocation.rs). */
function cashClass(a: Account): AssetClass | null {
  if (a.asset_class) return a.asset_class;
  switch (a.envelope_type) {
    case "livret_a": case "ldds": case "lep": case "pel": return "money_market";
    case "assurance_vie": return "funds_euro";
    case "pea": case "pea_pme": case "cto": return "cash";
    default: return null;
  }
}

const CLASS_GLYPH: Partial<Record<AssetClass, GlyphName>> = {
  stocks: "trend", bonds: "percent", funds_euro: "shield", money_market: "layers", cash: "coin",
  real_estate: "house", crypto: "btc", commodities: "spark", private_equity: "users",
};

export function buildPatrimoine(data: PatrimoineData, o: Options): PatrimoineView {
  const perAccount = data.projection?.per_account ?? [];
  const shownAccounts = data.accounts.filter((a) => o.qui === "tous" || o.ownerOf(a.id) === o.qui);
  const breakdown = data.history.length > 0 ? decompose(data, o.from, o.to, o.to) : null;
  const perAcc = new Map(breakdown?.perAccount.map((p) => [p.accountId, p]) ?? []);
  const maturities = new Map(data.maturities.map((m) => [m.account_id, m]));
  // Sur tous les comptes : l'abattement AV se répartit entre les contrats du titulaire.
  const exit = exitTaxes(data, o.ownerOf);

  const accountLines: Omit<AccountLine, "weight">[] = shownAccounts.map((a) => {
    const balance = currentBalanceOf(a, perAccount);
    const versed = versedNet(a, data.entries);
    const portfolio = data.portfolios[a.id];
    const reading = lastReadingDate(a.id, data.entries);
    const m = maturities.get(a.id);
    const b = perAcc.get(a.id);
    return {
      kind: "account",
      id: a.id,
      account: a,
      ownerId: o.ownerOf(a.id),
      balance,
      versed,
      variation: b ? { delta: b.end - b.start, versements: b.versements, added: b.ajoute !== 0 || (b.start === 0 && b.end !== 0) } : null,
      perf: perfViewOf(a, data.account_returns[a.id], portfolio, reading, o.to),
      ceiling: ceilingOf(data.envelope_summaries.find((e) => e.account_id === a.id)),
      maturity: maturityOf(a, m),
      reading,
      exitTax: exit.get(a.id) ?? null,
    };
  });
  const props = propertyLines(data, o);
  const total = accountLines.reduce((t, l) => t + l.balance, 0) + props.reduce((t, p) => t + p.balance, 0);
  const pct = (v: number) => (total > 0 ? (v / total) * 100 : 0);

  // ── Par enveloppe ──
  const byGroup = new Map<PatrimoineGroup, PatrimoineLine[]>();
  for (const l of accountLines) {
    const g = groupOf(l.account);
    byGroup.set(g, [...(byGroup.get(g) ?? []), { ...l, weight: pct(l.balance) }]);
  }
  if (props.length > 0) byGroup.set("immo", props.map((p) => ({ ...p, weight: pct(p.balance) })));
  const groups: Group[] = [...byGroup.entries()]
    .map(([key, lines]) => {
      const sum = lines.reduce((t, l) => t + l.balance, 0);
      return { key, ...GROUP_META[key], total: sum, share: pct(sum), lines: [...lines].sort((a, b) => b.balance - a.balance) };
    })
    .sort((a, b) => b.total - a.total);

  // ── Par classe d'actifs : la part espèces et les lignes de chaque compte ──
  const pieces = new Map<string, ClassPiece[]>();
  const push = (cls: string, p: Omit<ClassPiece, "weight">) => {
    if (Math.abs(p.balance) < 0.005) return;
    pieces.set(cls, [...(pieces.get(cls) ?? []), { ...p, weight: pct(p.balance) }]);
  };
  for (const l of accountLines) {
    const a = l.account;
    const lines = data.portfolios[a.id]?.lines ?? [];
    const byClass = new Map<AssetClass, { value: number; tickers: string[] }>();
    for (const line of lines) {
      const cls = line.position.asset_class ?? "stocks";
      const cur = byClass.get(cls) ?? { value: 0, tickers: [] };
      cur.value += line.market_value ?? line.position.shares * line.position.avg_cost;
      cur.tickers.push(line.position.ticker);
      byClass.set(cls, cur);
    }
    const titles = [...byClass.values()].reduce((t, c) => t + c.value, 0);
    for (const [cls, c] of byClass) {
      push(cls, { kind: "piece", id: `${a.id}#${cls}`, targetId: a.id, target: "account", label: a.label, sub: c.tickers.join(", "), ownerId: l.ownerId, balance: c.value });
    }
    const cash = l.balance - titles;
    push(cashClass(a) ?? "unclassified", {
      kind: "piece", id: `${a.id}#cash`, targetId: a.id, target: "account", label: a.label,
      sub: lines.length > 0 ? cashLabel(a.envelope_type) : "Solde", ownerId: l.ownerId, balance: cash,
    });
  }
  for (const p of props) {
    push("real_estate", { kind: "piece", id: `${p.id}#immo`, targetId: p.id, target: "property", label: p.label, sub: "Part nette", ownerId: p.holders.length === 1 ? p.holders[0].profileId : null, balance: p.balance });
  }
  const classes: ClassGroup[] = [...pieces.entries()]
    .map(([key, lines]) => {
      const sum = lines.reduce((t, l) => t + l.balance, 0);
      const label = key === "unclassified" ? "À classer" : CLASS_LABELS[key as AssetClass];
      return {
        key,
        label,
        short: label,
        desc: key === "unclassified" ? "À renseigner dans le compte" : "",
        glyph: CLASS_GLYPH[key as AssetClass] ?? "info",
        total: sum,
        share: pct(sum),
        lines: [...lines].sort((a, b) => b.balance - a.balance),
      };
    })
    .sort((a, b) => b.total - a.total);

  return {
    total,
    accountCount: accountLines.length,
    propertyCount: props.length,
    groups,
    classes,
    exitTax: accountLines.some((l) => l.exitTax && !l.exitTax.estimated && l.exitTax.reason === "versed")
      ? null
      : accountLines.reduce((t, l) => t + (l.exitTax?.estimated ? l.exitTax.tax : 0), 0) + props.reduce((t, p) => t + (p.exitTax ?? 0), 0),
    ifi: ifiOf(props.map((p) => ({ value: p.value, crd: p.crd, share: p.share, usage: p.usage }))),
  };
}
