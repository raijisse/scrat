import { useId, useState } from "react";
import { invoke } from "../invoke-adapter";
import { useAppData } from "../AppDataContext";
import { ENVELOPE_LABELS } from "../utils";
import { markOnboardingDone } from "../utils/onboarding";
import { parseAmount } from "../utils/parseAmount";
import { AmountInput, Button, IconButton, Money } from "./ui";
import { Field } from "./settings/Field";
import { ScratMark } from "./shell/ShellIcon";
import { HouseholdForm } from "./HouseholdModal";
import { FirstProfileForm, type FirstProfileValues } from "./onboarding/FirstProfileForm";
import { QuickAccountForm } from "./onboarding/QuickAccountForm";
import "./OnboardingWizard.css";

type Step = "welcome" | "accounts" | "foyer" | "objective";
const STEPS: Step[] = ["welcome", "accounts", "foyer", "objective"];

interface Props {
  onDone: () => void;
  /** Installation neuve : aucun profil encore. L'accueil demande le prénom
   *  (et celui du/de la conjoint·e) et crée le(s) profil(s). */
  needsProfile?: boolean;
}

/**
 * Premier lancement, dans l'ordre : prénom (et conjoint·e) → premiers comptes
 * avec leur valeur actuelle → foyer fiscal (optionnel) → objectif (optionnel).
 * La visite guidée vient APRÈS, sur les vraies données (OnboardingGate la
 * lance à la fin) : plus de visite sur des comptes d'exemple (ux-d09).
 */
export function OnboardingWizard({ onDone, needsProfile = false }: Props) {
  const { accounts, profiles, projection, currency, reload, currentProfile, createProfile } = useAppData();
  const uid = useId();
  const [step, setStep] = useState<Step>("welcome");
  const [profileError, setProfileError] = useState<string | null>(null);
  const [partnerId, setPartnerId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [objAmount, setObjAmount] = useState("");
  const [objDate, setObjDate] = useState("");
  const [busy, setBusy] = useState(false);

  const index = STEPS.indexOf(step);
  const back = () => { if (index > 0) setStep(STEPS[index - 1]); };
  const partner = profiles.find((p) => p.id === partnerId);
  const valueOf = (id: string, fallback: number) => projection?.per_account.find((p) => p.account_id === id)?.current_balance ?? fallback;

  /** Crée le profil de la personne (ouvert) puis celui du/de la conjoint·e
   *  (sans basculer dessus, et sans lui reproposer cet accueil). */
  const createFirstProfiles = async ({ name, partner: partnerName }: FirstProfileValues) => {
    setBusy(true);
    setProfileError(null);
    try {
      await createProfile(name);
      if (partnerName) {
        const p = await createProfile(partnerName, { switchTo: false });
        markOnboardingDone(p.id);
        setPartnerId(p.id);
      }
      setStep("accounts");
    } catch (e) {
      setProfileError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    await invoke("delete_account", { accountId: id });
    setRemoving(null);
    await reload();
  };

  const finishObjective = async () => {
    const amount = parseAmount(objAmount);
    if (Number.isFinite(amount) && amount > 0) {
      await invoke("set_ultimate_target", { amount, targetDate: objDate || null });
      await reload();
    }
    onDone();
  };

  const foyerFormId = `${uid}-foyer`;
  const declarants = [currentProfile, partnerId].filter((x): x is string => !!x);

  return (
    <div className="ob-overlay">
      <div className="ob-card" role="dialog" aria-modal="true" aria-label="Mise en place">
        <div className="ob-top">
          <span className="ob-brand">
            <ScratMark size={26} />
            <span>Scrat</span>
          </span>
          <span className="ob-progress" aria-hidden="true">
            {STEPS.map((s, i) => <i key={s} className={i < index ? "done" : i === index ? "on" : undefined} />)}
          </span>
          <span className="ob-progress-label">{index + 1} / {STEPS.length}</span>
        </div>
        {index > 0 && (
          <button type="button" className="ob-back" onClick={back}>← Précédent</button>
        )}

        {step === "welcome" && (
          <div className="ob-step">
            <h1 className="ob-title">Bienvenue dans Scrat</h1>
            <p className="ob-lead">
              Scrat suit ton patrimoine : ce que tu épargnes, ce que ça rapporte et ce que l'impôt y change. Trois
              minutes pour démarrer ; tout restera modifiable.
            </p>
            {needsProfile && profiles.length === 0 ? (
              <FirstProfileForm busy={busy} error={profileError} submitLabel="C'est parti" onSubmit={createFirstProfiles} />
            ) : (
              <div className="ob-actions">
                <Button variant="primary" size="lg" onClick={() => setStep("accounts")}>C'est parti</Button>
              </div>
            )}
          </div>
        )}

        {step === "accounts" && (
          <div className="ob-step">
            <h2 className="ob-title">Tes comptes</h2>
            <p className="ob-lead">
              Ajoute tes livrets, ton PEA, ton assurance-vie… avec leur valeur d'aujourd'hui. Les détails (lignes d'un
              PEA, versements passés) pourront venir plus tard, depuis chaque compte.
            </p>
            <ul className="ob-accounts">
              {accounts.map((a) => {
                const type = a.asset_class === "crypto" ? "Crypto" : ENVELOPE_LABELS[a.envelope_type];
                return (
                <li key={a.id}>
                  <span className="ob-account-name">
                    {a.label}
                    {type !== a.label && <span className="ob-account-type">{type}</span>}
                  </span>
                  <Money value={valueOf(a.id, a.initial_balance)} currency={currency} />
                  {removing === a.id ? (
                    <Button variant="danger" onClick={() => void remove(a.id)}>Retirer</Button>
                  ) : (
                    <IconButton icon="x" variant="ghost" label={`Retirer ${a.label}`} onClick={() => setRemoving(a.id)} />
                  )}
                </li>
                );
              })}
              {accounts.length === 0 && <li className="ob-empty">Aucun compte pour l'instant.</li>}
            </ul>
            <QuickAccountForm onAdded={() => void reload()} />
            {partner && (
              <p className="u-note">Les comptes de {partner.name} s'ajoutent depuis son profil, une fois la mise en place finie.</p>
            )}
            <div className="ob-actions">
              <Button variant="primary" size="lg" onClick={() => setStep("foyer")}>Continuer</Button>
            </div>
          </div>
        )}

        {step === "foyer" && (
          <div className="ob-step">
            <h2 className="ob-title">Foyer fiscal</h2>
            <p className="ob-lead">
              Optionnel. Avec tes revenus et tes parts, Scrat estime l'impôt économisé par tes versements PER et suit
              tes plafonds. Tu pourras le faire plus tard dans Fiscalité &amp; foyer.
            </p>
            <HouseholdForm
              profiles={profiles}
              household={null}
              preselect={declarants}
              formId={foyerFormId}
              onSaved={() => { void reload(); setStep("objective"); }}
            />
            <div className="ob-actions">
              <Button variant="secondary" size="lg" onClick={() => setStep("objective")}>Passer</Button>
              <Button variant="primary" size="lg" type="submit" form={foyerFormId}>Enregistrer le foyer</Button>
            </div>
          </div>
        )}

        {step === "objective" && (
          <form
            className="ob-step"
            onSubmit={(e) => { e.preventDefault(); void finishObjective(); }}
          >
            <h2 className="ob-title">Objectif long terme</h2>
            <p className="ob-lead">Optionnel. Un cap qui motive : le patrimoine que tu vises, et pour quand.</p>
            <div className="ob-row">
              <Field label="Montant visé" htmlFor={`${uid}-obj`}>
                <span className="hh-amount">
                  <AmountInput id={`${uid}-obj`} className="fld-input" placeholder="Ex. 300 000" value={objAmount} onChange={(raw) => setObjAmount(raw)} />
                  <span className="hh-cur" aria-hidden="true">€</span>
                </span>
              </Field>
              <Field label="Date cible (optionnel)" htmlFor={`${uid}-date`}>
                <input id={`${uid}-date`} className="fld-input" type="date" value={objDate} onChange={(e) => setObjDate(e.target.value)} />
              </Field>
            </div>
            <div className="ob-actions">
              <Button variant="secondary" size="lg" onClick={onDone}>Passer</Button>
              <Button variant="primary" size="lg" type="submit">Terminer</Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
