import { useState } from "react";
import { Link } from "react-router-dom";
import { invoke } from "../../invoke-adapter";
import type { FinishProjectRequest } from "../../types";
import { lastCash } from "../../utils/cash";
import { todayLocalIso } from "../../utils/dates";
import { operationError } from "../../utils/operations";
import { kindOf, type PersonData, type PersonSplit, type ProjectLine } from "../../utils/projects";
import { accountPath } from "../shell/routes";
import { Button, Money, Sheet } from "../ui";
import "../patrimoine/patrimoine.css";
import "./ProjectsCard.css";

interface Props {
  line: ProjectLine;
  people: PersonData[];
  split: Record<string, PersonSplit>;
  names: (profileId: string) => string;
  /** Personne de la vue : ses comptes mènent à leur page (« Vendre »). */
  selfId: string;
  /** Données de l'autre pas lues : un projet commun ne peut pas être dit dépensé (ses retraits manqueraient). */
  incomplete?: boolean;
  onClose: () => void;
  onDone: () => void | Promise<void>;
  currency?: string;
}

interface Take {
  profileId: string;
  accountId: string;
  label: string;
  amount: number;
  /** Espèces insuffisantes : vendre d'abord. */
  short: boolean;
}

/**
 * « C'est fait ? » : l'argent est conservé (les parts ne comptent plus), ou
 * dépensé (un retrait par compte, chez son titulaire, après confirmation).
 */
export function FinishProjectSheet({ line, people, split, names, selfId, incomplete = false, onClose, onDone, currency }: Props) {
  const [step, setStep] = useState<"ask" | "spent">("ask");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const takes: Take[] = people.flatMap((p) =>
    p.accounts.flatMap((a) => {
      const amount = split[p.profileId]?.accounts[a.id]?.parts[line.key] ?? 0;
      if (!(amount > 0)) return [];
      const label = p.profileId === selfId ? a.label : `${a.label} · ${names(p.profileId)}`;
      return [{ profileId: p.profileId, accountId: a.id, label, amount, short: lastCash(a.id, p.entries, p.accounts) < amount - 0.005 }];
    }),
  );
  const property = kindOf(line.project) === "property";
  const blocked = takes.some((t) => t.short);

  const finish = async (request: FinishProjectRequest) => {
    setBusy(true);
    setError(null);
    try {
      await invoke("finish_project", { profileId: line.profileId, projectId: line.project.id, request });
      await onDone();
      onClose();
    } catch (err) {
      setError(operationError(err, "Rien n'a été enregistré. Réessaie."));
      setBusy(false);
    }
  };
  const today = todayLocalIso();
  const kept = () => void finish({ spent: false, date: today, withdrawals: [] });
  const spent = () =>
    void finish({
      spent: true,
      date: today,
      withdrawals: takes.map((t) => ({ profile_id: t.profileId, account_id: t.accountId, amount: t.amount })),
    });

  return (
    <Sheet
      open
      onClose={onClose}
      title={line.project.label}
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          {step === "ask" ? (
            <>
              <Button variant="ghost" disabled={busy || (incomplete && line.project.shared)} onClick={() => setStep("spent")}>{property ? "Acheté" : "Dépensé"}</Button>
              <Button variant="primary" disabled={busy} onClick={property ? onClose : kept}>{property ? "Pas encore" : "Conservé"}</Button>
            </>
          ) : (
            <>
              <Button variant="ghost" disabled={busy} onClick={() => setStep("ask")}>Retour</Button>
              <Button variant="primary" disabled={busy || blocked} onClick={spent}>{busy ? "…" : "Confirmer"}</Button>
            </>
          )}
        </div>
      }
    >
      <div className="pat-form">
        <p className="projects-row-pace">C'est fait ?</p>
        {step === "spent" && (
          <ul className="projects-rows" aria-label="Retraits">
            {takes.map((t) => (
              <li key={`${t.profileId}:${t.accountId}`} className="projects-take">
                <span className="projects-row-label">{t.label}</span>
                <Money value={-t.amount} signed currency={currency} />
                {t.short &&
                  (t.profileId === selfId ? (
                    <Link className="projects-take-sell" to={accountPath(t.accountId)}>Vendre</Link>
                  ) : (
                    <span className="projects-take-sell">Vendre</span>
                  ))}
              </li>
            ))}
          </ul>
        )}
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </div>
    </Sheet>
  );
}
