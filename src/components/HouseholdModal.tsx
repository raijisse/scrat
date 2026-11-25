import { useId, useRef, useState } from "react";
import { invoke } from "../invoke-adapter";
import type { CeilingMode, Household, Profile } from "../types";
import { parseAmount } from "../utils/parseAmount";
import { useOffline } from "../utils/offline";
import { joinNames } from "../ScopeContext";
import { fmtNumber } from "../utils/format";
import { todayLocalIso } from "../utils/dates";
import type { FoyerField } from "./shell/routes";
import { AmountInput, Button, Check, Field, InfoTip, Segmented, Sheet } from "./ui";
import "./HouseholdModal.css";

/** Année prêtée à un plafond saisi avant que l'année soit gardée (miroir de
 *  LEGACY_CEILING_YEAR, storage/model.rs). */
export const LEGACY_CEILING_YEAR = 2026;

/** Champ à ouvrir directement : les revenus, ou le plafond PER d'un déclarant. */
export interface HouseholdFocus {
  field: FoyerField;
  profileId?: string | null;
}

const CEILING_OPTIONS: { value: CeilingMode; label: string }[] = [
  { value: "disabled", label: "Non suivi" },
  { value: "estimated", label: "Estimé" },
  { value: "exact", label: "Avis d'impôt" },
];

/** Parts du quotient familial : 1 par adulte, ½ pour chacun des deux premiers
 *  enfants, 1 à partir du troisième. */
export function derivedParts(adults: number, children: number): number {
  let parts = Math.max(1, adults);
  for (let i = 0; i < children; i++) parts += i < 2 ? 0.5 : 1;
  return parts;
}

const num = (s: string) => {
  const v = parseAmount(s);
  return Number.isFinite(v) ? v : 0;
};

interface FormProps {
  profiles: Profile[];
  household: Household | null;
  /** id du <form>, pour un bouton « Enregistrer » posé hors du formulaire. */
  formId: string;
  onSaved: () => void;
  /** Déclarants cochés d'office (couple créé au premier lancement). */
  preselect?: string[];
  /** Après une suppression du foyer. */
  onDeleted?: () => void;
  /** Champ qui prend le focus (alerte « À compléter » ou « Avis d'impôt »). */
  focus?: HouseholdFocus;
}

/**
 * Formulaire du foyer fiscal : déclarants et revenus, suivi du plafond PER,
 * parts, mutualisation. Utilisé dans la feuille « Modifier le foyer » et dans
 * l'étape « Foyer fiscal » du premier lancement. Chaque terme est défini une
 * fois, sous le champ qui le demande.
 */
const INCOME_INFO = "Ligne « revenu net imposable » de la dernière déclaration (avis d'impôt).";
const CEILING_INFO =
  "Ce que chacun peut déduire en versant sur un PER. Estimé : 10 % des revenus, au moins 4 710 €. Avis d'impôt : le montant exact, rubrique « Plafond épargne retraite », reports inclus. Plus de déduction après 70 ans.";
const PARTS_INFO =
  "1 par adulte, ½ pour chacun des deux premiers enfants, 1 à partir du troisième. À corriger si ta situation diffère (parent isolé, invalidité…).";

export function HouseholdForm({ profiles, household, formId, onSaved, preselect, onDeleted, focus }: FormProps) {
  const offline = useOffline();
  const decl = household?.declarants ?? [];
  const initialPicked = decl.length ? decl.map((d) => d.profile_id) : (preselect ?? []);
  // Le déclarant visé par le lien, sinon le premier.
  const focusId = focus ? (focus.profileId && initialPicked.includes(focus.profileId) ? focus.profileId : initialPicked[0]) : undefined;
  const thisYear = +todayLocalIso().slice(0, 4);
  const [label, setLabel] = useState(() => {
    if (household) return household.label;
    const names = initialPicked.map((id) => profiles.find((p) => p.id === id)?.name).filter((n): n is string => !!n);
    return names.length ? `Foyer ${joinNames(names)}` : "Mon foyer";
  });
  const [picked, setPicked] = useState<Record<string, boolean>>(Object.fromEntries(initialPicked.map((id) => [id, true])));
  const [income, setIncome] = useState<Record<string, string>>(
    Object.fromEntries(decl.map((d) => [d.profile_id, d.taxable_income ? fmtNumber(d.taxable_income) : ""])),
  );
  // Le lien « reporter le plafond » ouvre directement le montant de l'avis.
  const [ceilingMode, setCeilingMode] = useState<Record<string, CeilingMode>>(
    Object.fromEntries(
      decl.map((d) => [d.profile_id, focus?.field === "plafond" && d.profile_id === focusId ? "exact" : d.ceiling_mode ?? "disabled"]),
    ),
  );
  const [ceilingAmount, setCeilingAmount] = useState<Record<string, string>>(
    Object.fromEntries(decl.map((d) => [d.profile_id, d.ceiling_amount != null ? fmtNumber(d.ceiling_amount) : ""])),
  );
  // Année du plafond saisi : gardée tant que le montant ne change pas ; un
  // montant saisi ou modifié vaut pour cette année (celle de l'avis reçu).
  const storedYear = Object.fromEntries(decl.map((d) => [d.profile_id, d.ceiling_year ?? LEGACY_CEILING_YEAR]));
  const [ceilingTouched, setCeilingTouched] = useState<Record<string, boolean>>({});
  const yearOf = (id: string) => (ceilingTouched[id] || storedYear[id] == null ? thisYear : storedYear[id]);
  // Un couple qui se déclare ensemble mutualise par défaut ; null = pas encore choisi.
  const [mutualizeChoice, setMutualize] = useState<boolean | null>(household ? !!household.mutualize_ceilings : null);
  const mutualize = mutualizeChoice ?? true;
  const [children, setChildren] = useState("0");
  const [partsOverride, setPartsOverride] = useState<string>(household ? String(household.parts) : "");
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const busy = useRef(false);
  const uid = useId();

  const pickedIds = profiles.filter((p) => picked[p.id]).map((p) => p.id);
  const autoParts = derivedParts(pickedIds.length, parseInt(children, 10) || 0);
  const parts = partsOverride !== "" ? parseFloat(partsOverride.replace(",", ".")) : autoParts;
  // Nouveau déclarant : l'estimation (10 % des revenus) vaut mieux que rien.
  const modeOf = (id: string): CeilingMode => ceilingMode[id] ?? (household ? "disabled" : "estimated");

  const save = async () => {
    if (busy.current) return;
    if (pickedIds.length === 0) {
      setError("Coche au moins un déclarant.");
      return;
    }
    if (!(parts > 0)) {
      setError("Le nombre de parts doit être positif.");
      return;
    }
    const payload: Household = {
      id: household?.id ?? `foyer-${pickedIds.join("-")}`,
      label: label.trim() || "Mon foyer",
      parts,
      declarants: pickedIds.map((id) => ({
        profile_id: id,
        taxable_income: num(income[id] ?? ""),
        ceiling_mode: modeOf(id),
        ceiling_amount: modeOf(id) === "exact" && ceilingAmount[id]?.trim() ? num(ceilingAmount[id]) : null,
        ceiling_year: modeOf(id) === "exact" && ceilingAmount[id]?.trim() ? yearOf(id) : null,
      })),
      mutualize_ceilings: pickedIds.length >= 2 && mutualize,
    };
    busy.current = true;
    setError(null);
    try {
      await invoke("set_household", { household: payload });
      onSaved();
    } catch (err) {
      // Le serveur refuse un revenu négatif ou des parts nulles : on le dit.
      setError(typeof err === "string" ? err : err instanceof Error ? err.message : "Enregistrement refusé");
    } finally {
      busy.current = false;
    }
  };

  const remove = async () => {
    if (!household || busy.current) return;
    busy.current = true;
    try {
      await invoke("delete_household", { householdId: household.id });
      onDeleted?.();
    } catch (err) {
      setError(typeof err === "string" ? err : err instanceof Error ? err.message : "Suppression refusée");
    } finally {
      busy.current = false;
    }
  };

  return (
    <form
      id={formId}
      className="hh-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!offline) void save();
      }}
    >
      <Field label="Nom du foyer" htmlFor={`${uid}-label`}>
        <input id={`${uid}-label`} className="ui-input" value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} />
      </Field>

      <fieldset className="hh-decl">
        <legend className="ui-field-label">Déclarants</legend>
        {profiles.map((p) => (
          <div key={p.id} className={picked[p.id] ? "hh-person hh-person--on" : "hh-person"}>
            <Check checked={!!picked[p.id]} onChange={(v) => setPicked({ ...picked, [p.id]: v })}>
              {p.name}
            </Check>
            {picked[p.id] && (
              <div className="hh-person-fields">
                <Field label="Revenu net imposable" htmlFor={`${uid}-inc-${p.id}`} info={INCOME_INFO}>
                  <span className="hh-amount">
                    <AmountInput
                      id={`${uid}-inc-${p.id}`}
                      className="ui-input"
                      aria-label={`Revenu imposable de ${p.name}`}
                      placeholder="0"
                      data-autofocus={(focus?.field === "revenus" && p.id === focusId) || undefined}
                      value={income[p.id] ?? ""}
                      onChange={(raw) => setIncome({ ...income, [p.id]: raw })}
                    />
                    <span className="hh-cur" aria-hidden="true">€</span>
                  </span>
                </Field>
                <div className="ui-field">
                  <span className="ui-field-label-row">
                    <span className="ui-field-label" id={`${uid}-ceil-${p.id}`}>Plafond PER</span>
                    <InfoTip label="Plafond PER" text={CEILING_INFO} />
                  </span>
                  <Segmented
                    variant="ui"
                    block
                    label={`Suivi du plafond PER de ${p.name}`}
                    options={CEILING_OPTIONS}
                    value={modeOf(p.id)}
                    onChange={(v) => setCeilingMode({ ...ceilingMode, [p.id]: v })}
                  />
                  {modeOf(p.id) === "exact" && (
                    <>
                      <span className="hh-amount">
                        <AmountInput
                          className="ui-input"
                          aria-label={`Plafond disponible de ${p.name} en ${yearOf(p.id)}`}
                          placeholder={`Plafond épargne retraite ${thisYear}`}
                          data-autofocus={(focus?.field === "plafond" && p.id === focusId) || undefined}
                          value={ceilingAmount[p.id] ?? ""}
                          onChange={(raw) => {
                            setCeilingAmount({ ...ceilingAmount, [p.id]: raw });
                            setCeilingTouched({ ...ceilingTouched, [p.id]: true });
                          }}
                        />
                        <span className="hh-cur" aria-hidden="true">€</span>
                      </span>
                      {/* Le plafond d'un autre avis ne vaut plus cette année : à reporter. */}
                      {ceilingAmount[p.id]?.trim() && yearOf(p.id) !== thisYear && (
                        <span className="ui-field-hint hh-stale">Plafond {yearOf(p.id)} · à reporter</span>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        ))}
      </fieldset>

      <div className="hh-row">
        <Field label="Enfants à charge" htmlFor={`${uid}-children`}>
          <input
            id={`${uid}-children`}
            className="ui-input"
            type="number"
            inputMode="numeric"
            min="0"
            max="12"
            value={children}
            onChange={(e) => setChildren(e.target.value)}
          />
        </Field>
        <Field label="Parts (quotient familial)" htmlFor={`${uid}-parts`} info={PARTS_INFO}>
          <input
            id={`${uid}-parts`}
            className="ui-input"
            type="number"
            inputMode="decimal"
            min="0.5"
            step="0.5"
            value={partsOverride !== "" ? partsOverride : String(autoParts)}
            onChange={(e) => setPartsOverride(e.target.value)}
          />
        </Field>
      </div>

      {pickedIds.length >= 2 && (
        <Check
          checked={mutualize}
          onChange={setMutualize}
          hint="Couple marié ou pacsé."
        >
          Mutualiser les plafonds PER
        </Check>
      )}


      {offline && <p className="ui-field-hint">Hors ligne : lecture seule.</p>}
      {error && (
        <p className="ui-field-error" role="alert">
          {error}
        </p>
      )}

      {household && onDeleted && (
        <div className="hh-delete">
          {confirmDelete ? (
            <>
              <span className="ui-field-hint">Le foyer disparaît ; les profils et leurs comptes restent.</span>
              <Button variant="danger" onClick={remove} disabled={offline}>
                Confirmer la suppression
              </Button>
              <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
                Annuler
              </Button>
            </>
          ) : (
            <Button variant="ghost" className="hh-delete-btn" onClick={() => setConfirmDelete(true)}>
              Supprimer ce foyer
            </Button>
          )}
        </div>
      )}
    </form>
  );
}

interface Props {
  profiles: Profile[];
  household: Household | null;
  onClose: () => void;
  onSaved: () => void;
  /** Nouveau foyer : déclarants cochés d'office (le profil affiché). */
  preselect?: string[];
  /** Champ qui prend le focus à l'ouverture. */
  focus?: HouseholdFocus;
}

/** « Modifier le foyer » : le formulaire dans une feuille (bas d'écran sur
 *  téléphone, modale centrée au-delà). Monté par le parent quand il s'ouvre. */
export function HouseholdModal({ profiles, household, onClose, onSaved, preselect, focus }: Props) {
  const offline = useOffline();
  const formId = useId();
  const done = () => {
    onSaved();
    onClose();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title="Foyer fiscal"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="primary" type="submit" form={formId} disabled={offline}>
            Enregistrer
          </Button>
        </>
      }
    >
      <HouseholdForm profiles={profiles} household={household} preselect={preselect} formId={formId} onSaved={done} onDeleted={done} focus={focus} />
    </Sheet>
  );
}
