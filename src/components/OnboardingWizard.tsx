import { useState } from "react";
import { invoke } from "../invoke-adapter";
import { useAppData } from "../AppDataContext";
import { useTour } from "./tour/TourProvider";
import { isTourDone } from "../utils/onboarding";
import type { Account } from "../types";
import { AccountForm } from "./AccountForm";
import { AccountEditModal } from "./AccountEditModal";
import { DeleteAccountModal } from "./DeleteAccountModal";
import { HouseholdModal } from "./HouseholdModal";
import { FirstProfileForm, type FirstProfileValues } from "./onboarding/FirstProfileForm";
import "./OnboardingWizard.css";
import { Icon } from "./icons/Icon";

type Step = "welcome" | "accounts" | "foyer" | "objective";
const STEPS: Step[] = ["welcome", "accounts", "foyer", "objective"];

interface Props {
  onDone: () => void;
  /** Installation neuve : aucun profil encore. L'accueil demande le prénom
   *  (et celui du/de la conjoint·e) et crée le(s) profil(s). */
  needsProfile?: boolean;
}

export function OnboardingWizard({ onDone, needsProfile = false }: Props) {
  const { accounts, profiles, reload, currentProfile, createProfile } = useAppData();
  const tour = useTour();
  const [step, setStep] = useState<Step>("welcome");
  const [profileError, setProfileError] = useState<string | null>(null);
  const [addingSection, setAddingSection] = useState<null | "investissements" | "livrets">(null);
  const [editing, setEditing] = useState<Account | null>(null);
  const [deleting, setDeleting] = useState<Account | null>(null);
  const [foyerOpen, setFoyerOpen] = useState(false);
  const [objAmount, setObjAmount] = useState("");
  const [objDate, setObjDate] = useState("");
  const [busy, setBusy] = useState(false);

  const index = STEPS.indexOf(step);
  const back = () => { if (index > 0) setStep(STEPS[index - 1]); };

  const begin = (profileId: string) => {
    if (!isTourDone()) tour.start(profileId);
    setStep("accounts");
  };

  /** Crée le profil de la personne (ouvert) puis celui du/de la conjoint·e
   *  (sans basculer dessus), puis enchaîne comme « C'est parti ». */
  const createFirstProfiles = async ({ name, partner }: FirstProfileValues) => {
    setBusy(true);
    setProfileError(null);
    try {
      const me = await createProfile(name);
      if (partner) await createProfile(partner, { switchTo: false });
      begin(me.id);
    } catch (e) {
      setProfileError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const finishObjective = async () => {
    const amount = parseFloat(objAmount);
    if (Number.isFinite(amount) && amount > 0) {
      await invoke("set_ultimate_target", { amount, targetDate: objDate || null });
      await reload();
    }
    onDone();
  };

  // Pendant la visite guidée, on masque le wizard pour laisser voir l'app + le tour.
  // Quand le tour se termine (tour.active repasse à false), le wizard réapparaît à
  // l'étape "accounts" (déjà sélectionnée au lancement du tour) : le choix vient après.
  if (tour.active) return null;

  return (
    <>
      <div className="onboarding-overlay">
        <div className="onboarding-card" role="dialog" aria-modal="true" aria-label="Mise en place">
          <div className="onboarding-progress">
            {index > 0
              ? <button type="button" className="onboarding-back" onClick={back}>← Précédent</button>
              : <span className="onboarding-back-spacer" />}
            <span className="onboarding-dots" aria-hidden>
              {STEPS.map((s, i) => <span key={s} className={`onboarding-dot${i === index ? " onboarding-dot-on" : ""}`} />)}
            </span>
            <span className="onboarding-progress-label">{index + 1} / {STEPS.length}</span>
          </div>
          {step === "welcome" && (
            <div className="onboarding-step">
              <h1 className="onboarding-title">Bienvenue dans Scrat</h1>
              <p className="onboarding-lead">
                Scrat suit la <b>performance</b> de ton épargne et la <b>progression vers tes objectifs</b> —
                de quoi rester motivé. Configurons tes comptes en deux minutes.
              </p>
              {needsProfile && profiles.length === 0 ? (
                <FirstProfileForm busy={busy} error={profileError} submitLabel="C'est parti" onSubmit={createFirstProfiles} />
              ) : (
                <div className="onboarding-actions">
                  <button className="onboarding-primary" onClick={() => begin(currentProfile)}>C'est parti</button>
                </div>
              )}
            </div>
          )}

          {step === "accounts" && (
            <div className="onboarding-step">
              <h2 className="onboarding-step-title">Tes comptes</h2>
              <p className="onboarding-lead">Ajoute tes livrets et tes comptes d'investissement, avec leur solde du jour.</p>
              <ul className="onboarding-account-list">
                {accounts.map((a) => (
                  <li key={a.id} className="onboarding-account-row">
                    <span>{a.label}</span>
                    <span className="onboarding-account-actions">
                      <button className="edit-btn" aria-label={`Éditer ${a.label}`} onClick={() => setEditing(a)}><Icon name="edit" /></button>
                      <button className="edit-btn" aria-label={`Supprimer ${a.label}`} onClick={() => setDeleting(a)}><Icon name="close" /></button>
                    </span>
                  </li>
                ))}
                {accounts.length === 0 && <li className="onboarding-empty">Aucun compte — ajoute les tiens.</li>}
              </ul>
              <div className="onboarding-add-row">
                <button className="onboarding-secondary" onClick={() => setAddingSection("investissements")}>+ Compte d'investissement</button>
                <button className="onboarding-secondary" onClick={() => setAddingSection("livrets")}>+ Livret</button>
              </div>
              <div className="onboarding-actions">
                <button className="onboarding-primary" onClick={() => setStep("foyer")}>Continuer</button>
              </div>
            </div>
          )}

          {step === "foyer" && (
            <div className="onboarding-step">
              <h2 className="onboarding-step-title">Foyer fiscal</h2>
              <p className="onboarding-lead">Optionnel — pour estimer l'économie d'impôt de tes versements PER.</p>
              <div className="onboarding-actions">
                <button className="onboarding-secondary" onClick={() => setFoyerOpen(true)}>Configurer mon foyer</button>
                <button className="onboarding-primary" onClick={() => setStep("objective")}>Passer</button>
              </div>
            </div>
          )}

          {step === "objective" && (
            <div className="onboarding-step">
              <h2 className="onboarding-step-title">Objectif long terme</h2>
              <p className="onboarding-lead">Optionnel — un cap qui motive (ex. ton patrimoine cible).</p>
              <label className="onboarding-field">
                <span>Montant</span>
                <input className="form-input" type="number" step="any" value={objAmount} onChange={(e) => setObjAmount(e.target.value)} />
              </label>
              <label className="onboarding-field">
                <span>Date cible (optionnel)</span>
                <input className="form-input" type="date" value={objDate} onChange={(e) => setObjDate(e.target.value)} />
              </label>
              <div className="onboarding-actions">
                <button className="onboarding-secondary" onClick={onDone}>Passer</button>
                <button className="onboarding-primary" onClick={finishObjective}>Terminer</button>
              </div>
            </div>
          )}
        </div>
      </div>

      {addingSection && (
        <AccountForm
          section={addingSection}
          onClose={() => setAddingSection(null)}
          onCreated={() => reload()}
        />
      )}
      {editing && (
        <AccountEditModal account={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
      {deleting && (
        <DeleteAccountModal
          accountLabel={deleting.label}
          onClose={() => setDeleting(null)}
          onConfirm={async () => { await invoke("delete_account", { accountId: deleting.id }); setDeleting(null); reload(); }}
        />
      )}
      {foyerOpen && (
        <HouseholdModal profiles={profiles} household={null} onClose={() => setFoyerOpen(false)} onSaved={() => { setFoyerOpen(false); reload(); }} />
      )}
    </>
  );
}
