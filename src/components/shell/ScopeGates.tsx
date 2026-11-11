import type { ReactNode } from "react";
import { Navigate, useParams } from "react-router-dom";
import { useAppData } from "../../AppDataContext";
import { useScope, useWriteProfile } from "../../ScopeContext";
import type { Profile } from "../../types";
import { decideAccountRoute } from "./routeGuards";
import "./ScopeGates.css";

/** Encart « ouvrir dans le profil de … » : remplace une page qui ne sait pas
 *  (encore) s'afficher en foyer, au lieu de la bloquer sans issue. */
function ChooseProfilePanel({ title, body, candidates }: { title: string; body: string; candidates: Profile[] }) {
  const { chooseProfile } = useWriteProfile();
  return (
    <section className="scope-gate" role="status">
      <h1 className="scope-gate-title">{title}</h1>
      <p className="scope-gate-body">{body}</p>
      <div className="scope-gate-actions">
        {candidates.map((p) => (
          <button key={p.id} type="button" className="btn-primary scope-gate-btn" onClick={() => chooseProfile(p.id)}>
            Ouvrir le profil de {p.name}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Attente du 1er chargement : rien qui clignote, rien qui redirige. */
function RouteSkeleton() {
  return <div className="scope-gate-skeleton" aria-busy="true" aria-label="Chargement" />;
}

/**
 * Garde de /patrimoine/:accountId : attend les données avant toute décision
 * (lien profond, ux-m00), réécrit l'id quand le périmètre a changé, et tant
 * que la fiche n'est pas prête pour le foyer (`foyerReady`), propose d'ouvrir
 * le profil propriétaire.
 */
export function AccountRoute({ children, foyerReady = false }: { children: ReactNode; foyerReady?: boolean }) {
  const { accountId = "" } = useParams();
  const { everLoaded, accounts, currentProfile, profiles } = useAppData();
  const { scope, members } = useScope();
  const decision = decideAccountRoute(accountId, {
    everLoaded,
    accountIds: accounts.map((a) => a.id),
    scope,
    memberIds: members.map((m) => m.id),
    currentProfile,
    foyerReady,
  });
  switch (decision.kind) {
    case "wait": return <RouteSkeleton />;
    case "redirect": return <Navigate to={decision.to} replace />;
    case "show": return <>{children}</>;
    case "choose-profile": {
      const owner = profiles.find((p) => p.id === decision.profileId);
      const name = owner?.name ?? decision.profileId;
      return (
        <ChooseProfilePanel
          title="Fiche compte"
          body={`Ce compte appartient à ${name}. Sa fiche s'ouvre dans son profil, où tu peux aussi le mettre à jour.`}
          candidates={owner ? [owner] : []}
        />
      );
    }
  }
}

/** Garde de lien profond générique : rien avant le 1er chargement. */
export function DataRoute({ children }: { children: ReactNode }) {
  const { everLoaded } = useAppData();
  return everLoaded ? <>{children}</> : <RouteSkeleton />;
}

/**
 * Transitoire : page historique dont les écritures ne savent pas viser un
 * profil depuis le foyer. En foyer, on propose de choisir le profil plutôt
 * que d'afficher des boutons qui écriraient au mauvais endroit. À retirer
 * quand la page passe par useWriteProfile().
 */
export function ProfileRequired({ title, children }: { title: string; children: ReactNode }) {
  const { isFoyer, members } = useScope();
  if (!isFoyer) return <>{children}</>;
  return (
    <ChooseProfilePanel
      title={title}
      body="Cette page se consulte pour l'instant profil par profil. Choisis le profil à afficher."
      candidates={members}
    />
  );
}
