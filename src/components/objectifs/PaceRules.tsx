import { useState } from "react";
import { invoke } from "../../invoke-adapter";
import type { PaceMonth, PaceRule } from "../../types";
import { Money, Segmented } from "../ui";
import "./PaceRules.css";

/** Un mois repéré ou écarté du rythme d'un compte. */
export interface PaceRuleItem {
  /** Titulaire en vue foyer (écriture routée chez lui). */
  profileId?: string;
  /** Id du compte chez son titulaire (non préfixé). */
  accountId: string;
  /** « PEE Amundi », « Sam · PEE Amundi » en foyer. */
  label: string;
  pm: PaceMonth;
}

const RULES: { value: PaceRule; label: string }[] = [
  { value: "monthly", label: "Chaque mois" },
  { value: "yearly", label: "Chaque année" },
  { value: "once", label: "Une fois" },
];

const MONTHS_FR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const labelMonth = (month: string) => `${MONTHS_FR[+month.slice(5, 7) - 1] ?? ""} ${month.slice(0, 4)}`;

/** Règle effective ; un serveur d'avant ne la donne pas (écarté = une fois). */
export const ruleOf = (pm: PaceMonth): PaceRule => pm.rule ?? (pm.excluded ? "once" : "monthly");

/** Mois à montrer : repérés par la détection, choisis à la main, ou écartés. */
export function paceRuleItems<T extends { pm: PaceMonth }>(items: T[]): T[] {
  return items.filter(({ pm }) => pm.auto || pm.manual || ruleOf(pm) !== "monthly");
}

/**
 * Versements annuels et ponctuels (lot D, P3) : sur un mois repéré ou écarté,
 * « Chaque mois · Chaque année · Une fois ». La règle devinée vaut tant
 * qu'on n'a rien choisi ; seul un choix fait ici est enregistré.
 */
export function PaceRules({ items, currency, disabled, onChange }: {
  items: PaceRuleItem[];
  currency: string;
  disabled?: boolean;
  onChange: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const shown = paceRuleItems(items);
  if (shown.length === 0) return null;

  const choose = async (it: PaceRuleItem, rule: PaceRule) => {
    const key = `${it.profileId ?? ""}:${it.accountId}:${it.pm.month}`;
    setBusy(key);
    try {
      await invoke("set_pace_override", {
        ...(it.profileId ? { profileId: it.profileId } : {}),
        accountId: it.accountId,
        month: it.pm.month,
        included: rule === "monthly",
        rule,
      });
      onChange();
    } catch (err) {
      console.error("[scrat] set_pace_override failed", err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <span className="label-micro pace-title" aria-hidden="true">Versements hors rythme</span>
      <ul className="pace-rules" aria-label="Versements hors rythme">
        {shown.map((it) => {
          const key = `${it.profileId ?? ""}:${it.accountId}:${it.pm.month}`;
          const what = `${it.label} · ${labelMonth(it.pm.month)}`;
          return (
            <li key={key} className="pace-rule">
              <span className="pace-rule-what">
                {what} <Money value={it.pm.contribution} signed currency={currency} className="pace-rule-amount" />
              </span>
              <Segmented<PaceRule>
                variant="ui"
                label={what}
                value={ruleOf(it.pm)}
                onChange={(rule) => void choose(it, rule)}
                options={RULES.map((r) => ({ ...r, disabled: disabled || busy === key }))}
                className="pace-rule-seg"
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
