import { useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Account } from "../types";
import { parseAmount } from "../utils/parseAmount";
import { fmtNumber } from "../utils/format";
import { AmountInput, Button, Callout, Money, Sheet } from "./ui";
import "./NewYearBanner.css";

interface Props {
  accounts: Account[];
  previousYear: number;
  onComplete: () => void;
  currency: string;
}

/**
 * Nouvelle année : les objectifs de l'an passé sont archivés, on fixe ceux de
 * l'année (pré-remplis avec les précédents). Feuille modale, montée où que
 * l'on soit dans l'app ; « Plus tard » la ferme sans rien écrire.
 */
export function NewYearBanner({ accounts, previousYear, onComplete, currency }: Props) {
  const year = previousYear + 1;
  const [targets, setTargets] = useState<Record<string, string>>(
    Object.fromEntries(accounts.map((a) => [a.id, a.target > 0 ? fmtNumber(a.target, { maxDecimals: 2 }) : ""])),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    const payload = accounts.map((a) => {
      const v = parseAmount(targets[a.id] ?? "");
      return { account_id: a.id, target: Number.isFinite(v) && v >= 0 ? v : a.target };
    });
    try {
      await invoke("set_yearly_targets", { archiveYear: previousYear, targets: payload });
      onComplete();
    } catch (err) {
      console.error("[scrat] set_yearly_targets failed", err);
      setError("Échec de l'enregistrement — réessaie.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onComplete}
      dismissible={false}
      title={`Objectifs ${year}`}
      description={`Les objectifs ${previousYear} sont archivés. Définis ceux de ${year} : le solde que tu vises au 31 décembre, compte par compte.`}
      footer={
        <>
          <Button variant="secondary" onClick={onComplete}>
            Plus tard
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={submitting}>
            {submitting ? "Enregistrement…" : "Valider"}
          </Button>
        </>
      }
    >
      <form
        className="ny-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {accounts.map((a) => (
          <label key={a.id} className="ny-row">
            <span className="ny-text">
              <span className="ny-label">{a.label}</span>
              <span className="ny-prev">
                {previousYear} : {a.target > 0 ? <Money value={a.target} currency={currency} /> : "pas d'objectif"}
              </span>
            </span>
            <AmountInput
              className="form-input ny-input"
              aria-label={`Objectif ${year} : ${a.label}`}
              value={targets[a.id] ?? ""}
              placeholder="—"
              enterKeyHint="next"
              onChange={(raw) => setTargets((t) => ({ ...t, [a.id]: raw }))}
            />
          </label>
        ))}
        {error && (
          <Callout tone="warn" icon="alert">
            {error}
          </Callout>
        )}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Sheet>
  );
}
