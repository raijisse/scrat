import type { Account, EnvelopeType } from "../../types";
import type { GlyphName } from "../ui";
import type { RichText } from "../../utils/richText";
import { frenchDay } from "../../utils/growth";
import { fmtPct } from "../../utils/format";
import type { MaturityView } from "../../utils/accountRows";
import { AV_ALLOWANCE, PFU_RATE, SOCIAL_RATE } from "../../utils/exitTax";

/**
 * Ce qu'on dit de la fiscalité d'un compte : le badge de la colonne
 * « Plafond · échéance » et le contenu de la carte « Fiscalité du plan ».
 * Échéance atteinte, plafond, déduction : violet ; donnée manquante : ambre.
 * Les taux viennent des mêmes constantes que l'impôt de sortie (2026).
 * Phrasé : label + valeur courte, la règle détaillée derrière l'icône « i » ;
 * la date d'ouverture n'est pas répétée (pastille de l'en-tête de la fiche).
 */

export interface FiscalBadge {
  icon: GlyphName;
  tone: "violet" | "warn";
  text: RichText;
}

export interface TaxSavingLine {
  deductible: number;
  saving: number;
}

const PFU = fmtPct(PFU_RATE * 100);
const PS = fmtPct(SOCIAL_RATE * 100);

/** Cas de déblocage anticipé du PER : même texte sur la fiche et dans Fiscalité. */
export const PER_EARLY_RELEASE =
  "Achat de la résidence principale, ou accident de la vie : invalidité, décès du conjoint, surendettement, fin des droits au chômage.";

const isPea = (t: EnvelopeType) => t === "pea" || t === "pea_pme";

/** « 8 ans le 1er juin 2027 » : la date avec l'année suffit, sans « dans 6 mois ». */
function maturityText(m: MaturityView): string {
  const date = m.date ? frenchDay(m.date) : "";
  if (m.matured) return `${m.years} ans atteints le ${date}`;
  return `${m.years} ans le ${date}`;
}

/** Titre de la carte fiscale d'une fiche : seuls PEA, PER, PEE et PEL sont des
 *  « plans » ; l'assurance-vie est un contrat, un livret un livret. */
export function taxCardTitle(account: Pick<Account, "envelope_type" | "asset_class">): string {
  switch (account.envelope_type) {
    case "pea":
    case "pea_pme":
    case "per":
    case "pee":
    case "pel":
      return "Fiscalité du plan";
    case "assurance_vie":
      return "Fiscalité du contrat";
    case "livret_a":
    case "ldds":
    case "lep":
      return "Fiscalité du livret";
    default:
      return "Fiscalité du compte";
  }
}

/** Badge fiscal d'une ligne (colonne « Plafond · échéance » sans plafond). */
export function fiscalBadge(
  account: Pick<Account, "envelope_type" | "asset_class">,
  maturity: MaturityView | null,
  o: { taxSaving?: TaxSavingLine | null; year: string },
): FiscalBadge | null {
  const t = account.envelope_type;
  if (maturity?.missingDate) {
    return {
      icon: "alert",
      tone: "warn",
      text: [t === "pee" ? "Date d'adhésion à renseigner" : "Date d'ouverture à renseigner"],
    };
  }
  if (maturity && maturity.date) return { icon: maturity.matured ? "checkc" : "clock", tone: "violet", text: [maturityText(maturity)] };
  // La flat tax ne frappe que les gains : « sur les gains » serait redondant.
  if (t === "cto" || account.asset_class === "crypto") return { icon: "percent", tone: "violet", text: [`Flat tax ${PFU}`] };
  if (t === "per") {
    const s = o.taxSaving;
    if (s && s.deductible > 0) {
      return { icon: "fisc", tone: "violet", text: [{ money: s.deductible }, ` déduits en ${o.year} · `, { money: s.saving }, " d'impôt en moins"] };
    }
    return { icon: "fisc", tone: "violet", text: ["Versements déductibles du revenu"] };
  }
  if (t === "pee") return { icon: "lock", tone: "violet", text: ["Blocage 5 ans par versement"] };
  return null;
}

export interface FiscalPlan {
  callout?: { tone: "info" | "warn"; icon: GlyphName; text: RichText };
  /** `info` : la règle détaillée, derrière l'icône « i » du libellé. */
  rows: { label: string; value: string; info?: string }[];
  /** Note de bas de carte. */
  note?: RichText;
}

/** Contenu de la carte « Fiscalité du plan ». null : rien de fiable à dire.
 *  `avAllowance` : l'abattement AV du foyer du titulaire (avAllowanceOf). */
export function fiscalPlan(
  account: Pick<Account, "envelope_type" | "asset_class" | "opening_date">,
  maturity: MaturityView | null,
  o: { taxSaving?: TaxSavingLine | null; year: string; avAllowance?: number },
): FiscalPlan | null {
  const t = account.envelope_type;
  // « manquante » et non « à renseigner » : le lien « Renseigner » suit.
  const missing = maturity?.missingDate
    ? { tone: "warn" as const, icon: "alert" as GlyphName, text: [t === "pee" ? "Date d'adhésion manquante" : "Date d'ouverture manquante"] as RichText }
    : undefined;

  if (isPea(t)) {
    const date = maturity?.date ? frenchDay(maturity.date) : null;
    const callout = missing ?? (maturity && date
      ? maturity.matured
        ? { tone: "info" as const, icon: "checkc" as GlyphName, text: ["Retraits sans fermer le plan"] }
        : { tone: "info" as const, icon: "clock" as GlyphName, text: [`5 ans le ${date} · d'ici là, un retrait ferme le plan`] }
      : undefined);
    return {
      callout,
      rows: [
        { label: "Impôt sur le revenu", value: maturity?.matured ? "exonéré" : "12,8 % avant 5 ans" },
        { label: "Prélèvements sociaux", value: PS },
      ],
    };
  }
  if (t === "cto") {
    return {
      rows: [
        { label: "Impôt sur le revenu", value: "12,8 %" },
        { label: "Prélèvements sociaux", value: PS },
        { label: "Imposé", value: "à la vente et sur les dividendes" },
      ],
    };
  }
  if (t === "assurance_vie") {
    const date = maturity?.date ? frenchDay(maturity.date) : null;
    const allowance = o.avAllowance ?? AV_ALLOWANCE;
    const callout = missing ?? (maturity && date
      ? maturity.matured
        ? { tone: "info" as const, icon: "checkc" as GlyphName, text: ["Abattement de ", { money: allowance }, "/an sur les gains"] as RichText }
        : { tone: "info" as const, icon: "clock" as GlyphName, text: [`8 ans le ${date}`] }
      : undefined);
    return {
      callout,
      rows: [
        maturity?.matured
          ? { label: "Impôt sur le revenu", value: "7,5 % au-delà de l'abattement", info: "12,8 % sur la part des versements au-delà de 150\u00a0000\u00a0€." }
          : { label: "Impôt sur le revenu", value: "12,8 % avant 8 ans" },
        { label: "Prélèvements sociaux", value: "17,2 %" },
      ],
      // Avant 8 ans seulement : ce qui change à l'échéance (après, le bandeau le dit).
      note: maturity?.matured ? undefined : ["Après 8 ans : abattement de ", { money: allowance }, "/an sur les gains, puis 7,5 %"],
    };
  }
  if (t === "per") {
    const s = o.taxSaving;
    return {
      callout: s && s.deductible > 0
        ? { tone: "info", icon: "fisc", text: [{ money: s.deductible }, ` déduits en ${o.year} · `, { money: s.saving }, " d'impôt en moins"] }
        : undefined,
      rows: [
        { label: "Versements", value: "déductibles", info: "Du revenu imposable, dans la limite du plafond épargne retraite." },
        { label: "Disponibilité", value: "à la retraite", info: `Sauf déblocage anticipé : ${PER_EARLY_RELEASE.charAt(0).toLowerCase()}${PER_EARLY_RELEASE.slice(1)}` },
      ],
    };
  }
  if (t === "pee") {
    return {
      callout: missing,
      rows: [
        { label: "Disponibilité", value: "5 ans après chaque versement" },
        { label: "Plus-values", value: "exonérées d'impôt sur le revenu" },
      ],
    };
  }
  if (t === "livret_a" || t === "ldds" || t === "lep") {
    return {
      rows: [
        {
          label: "Intérêts",
          value: "exonérés",
          info: t === "lep"
            ? "Ni impôt ni prélèvements sociaux. Le LEP est sous condition de revenus, vérifiée chaque année par la banque."
            : "Ni impôt ni prélèvements sociaux.",
        },
      ],
    };
  }
  if (account.asset_class === "crypto") {
    return { rows: [{ label: "Plus-values de cession", value: `flat tax ${PFU}` }] };
  }
  return null;
}
