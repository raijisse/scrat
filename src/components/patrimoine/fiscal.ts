import type { Account, EnvelopeType } from "../../types";
import type { GlyphName } from "../ui";
import type { RichText } from "../../utils/richText";
import { frenchDay } from "../../utils/growth";
import { fmtPct } from "../../utils/format";
import type { MaturityView } from "../../utils/accountRows";
import { PFU_RATE, SOCIAL_RATE } from "../../utils/accountRows";

/**
 * Ce qu'on dit de la fiscalité d'un compte : le badge de la colonne
 * « Plafond · échéance » et le contenu de la carte « Fiscalité du plan ».
 * Échéance atteinte, plafond, déduction : violet ; donnée manquante : ambre.
 * Les taux viennent des mêmes constantes que l'impôt de sortie (2026).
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

/** « dans 6 mois », « dans 1 an et 3 mois ». */
export function inMonths(n: number): string {
  if (n <= 0) return "ce mois-ci";
  const y = Math.floor(n / 12);
  const m = n % 12;
  const parts = [y > 0 ? `${y} an${y > 1 ? "s" : ""}` : "", m > 0 ? `${m} mois` : ""].filter(Boolean);
  return `dans ${parts.join(" et ")}`;
}

const isPea = (t: EnvelopeType) => t === "pea" || t === "pea_pme";

function maturityText(m: MaturityView): string {
  const date = m.date ? frenchDay(m.date, true) : "";
  if (m.matured) return `${m.years} ans atteints le ${date}`;
  return `${m.years} ans le ${date}${m.monthsRemaining != null ? ` · ${inMonths(m.monthsRemaining)}` : ""}`;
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
      text: [t === "pee" ? "Date d'adhésion à renseigner (blocage 5 ans)" : "Date d'ouverture à renseigner"],
    };
  }
  if (maturity && maturity.date) return { icon: maturity.matured ? "checkc" : "clock", tone: "violet", text: [maturityText(maturity)] };
  if (t === "cto" || account.asset_class === "crypto") return { icon: "percent", tone: "violet", text: [`Flat tax ${PFU} sur les gains`] };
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
  rows: { label: string; value: string }[];
  /** Note de bas de carte. */
  note?: string;
}

/** Contenu de la carte « Fiscalité du plan ». null : rien de fiable à dire. */
export function fiscalPlan(
  account: Pick<Account, "envelope_type" | "asset_class" | "opening_date">,
  maturity: MaturityView | null,
  o: { taxSaving?: TaxSavingLine | null; year: string },
): FiscalPlan | null {
  const t = account.envelope_type;
  const opening = account.opening_date ? frenchDay(account.opening_date, true) : "à renseigner";
  const missing = maturity?.missingDate
    ? { tone: "warn" as const, icon: "alert" as GlyphName, text: [t === "pee" ? "Renseigne la date d'adhésion : chaque versement est bloqué 5 ans." : "Renseigne la date d'ouverture : elle fixe l'échéance fiscale."] as RichText }
    : undefined;

  if (isPea(t)) {
    const date = maturity?.date ? frenchDay(maturity.date, true) : null;
    const callout = missing ?? (maturity && date
      ? maturity.matured
        ? { tone: "info" as const, icon: "checkc" as GlyphName, text: [`5 ans atteints le ${date}. Retraits possibles sans clôturer, gains exonérés d'impôt sur le revenu.`] }
        : { tone: "info" as const, icon: "clock" as GlyphName, text: [`5 ans le ${date}${maturity.monthsRemaining != null ? ` (${inMonths(maturity.monthsRemaining)})` : ""}. Avant, un retrait clôture le plan et les gains supportent la flat tax de ${PFU}.`] }
      : undefined);
    return {
      callout,
      rows: [
        { label: "Ouverture", value: opening },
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
    const date = maturity?.date ? frenchDay(maturity.date, true) : null;
    const callout = missing ?? (maturity && date
      ? maturity.matured
        ? { tone: "info" as const, icon: "checkc" as GlyphName, text: [`8 ans atteints le ${date}. Abattement annuel de `, { money: 4600 }, " sur les gains retirés (", { money: 9200 }, " pour un couple)."] as RichText }
        : { tone: "info" as const, icon: "clock" as GlyphName, text: [`8 ans le ${date}${maturity.monthsRemaining != null ? ` (${inMonths(maturity.monthsRemaining)})` : ""} : l'abattement annuel s'appliquera ensuite aux gains retirés.`] }
      : undefined);
    return {
      callout,
      rows: [
        { label: "Ouverture", value: opening },
        { label: "Impôt sur le revenu", value: maturity?.matured ? "7,5 % au-delà de l'abattement" : "12,8 % avant 8 ans" },
        { label: "Prélèvements sociaux", value: "17,2 %" },
      ],
      note: "Taux de 7,5 % pour les versements jusqu'à 150\u00a0000\u00a0€ ; au-delà, 12,8 %.",
    };
  }
  if (t === "per") {
    const s = o.taxSaving;
    return {
      callout: s && s.deductible > 0
        ? { tone: "info", icon: "fisc", text: [{ money: s.deductible }, ` déduits en ${o.year} : `, { money: s.saving }, " d'impôt en moins."] }
        : undefined,
      rows: [
        { label: "Versements", value: "déductibles du revenu imposable" },
        { label: "Disponibilité", value: "à la retraite, sauf déblocage anticipé" },
      ],
    };
  }
  if (t === "pee") {
    return {
      callout: missing,
      rows: [
        { label: "Adhésion", value: opening },
        { label: "Disponibilité", value: "5 ans après chaque versement" },
        { label: "Plus-values", value: "exonérées d'impôt sur le revenu" },
      ],
    };
  }
  if (t === "livret_a" || t === "ldds" || t === "lep") {
    return {
      rows: [{ label: "Intérêts", value: "exonérés d'impôt et de prélèvements sociaux" }],
      note: t === "lep" ? "Éligibilité au LEP à revérifier chaque année (revenu fiscal de référence)." : undefined,
    };
  }
  if (account.asset_class === "crypto") {
    return { rows: [{ label: "Plus-values de cession", value: `flat tax ${PFU}` }] };
  }
  return null;
}
