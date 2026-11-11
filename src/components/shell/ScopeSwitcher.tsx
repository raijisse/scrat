import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useAppData } from "../../AppDataContext";
import { joinNames, useScope, type ProfileSummary, type Scope } from "../../ScopeContext";
import type { Household, Profile } from "../../types";
import { Money } from "../Money";
import { BottomSheet } from "../mobile/BottomSheet";
import { ShellIcon } from "./ShellIcon";
import "./ScopeSwitcher.css";

/** Pastille d'initiale : pleine pour le premier profil, douce pour les autres
 *  — deux tons du violet, pas une nouvelle teinte par personne. */
export function ScopeAvatar({ profile, solid, size = 28 }: { profile: Profile; solid: boolean; size?: 22 | 28 | 40 }) {
  return (
    <span className={`scope-av scope-av-${size} ${solid ? "scope-av-solid" : "scope-av-soft"}`} aria-hidden="true">
      {profile.name[0]?.toUpperCase() ?? "?"}
    </span>
  );
}

export function AvatarStack({ members, profiles, size = 28 }: { members: Profile[]; profiles: Profile[]; size?: 22 | 28 | 40 }) {
  return (
    <span className="scope-av-stack" aria-hidden="true">
      {members.map((m) => (
        <ScopeAvatar key={m.id} profile={m} solid={profiles.findIndex((p) => p.id === m.id) <= 0} size={size} />
      ))}
    </span>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;

/** « 5 comptes · bien en commun » : un bien est commun quand un autre profil
 *  porte le même libellé (c'est la règle de fusion de mergeProfiles). */
export function profileSubtitle(id: string, summaries: Record<string, ProfileSummary>): string | null {
  const s = summaries[id];
  if (!s) return null;
  const parts = [plural(s.accounts, "compte")];
  if (s.propertyKeys.length > 0) {
    const others = Object.entries(summaries).filter(([pid]) => pid !== id).flatMap(([, o]) => o.propertyKeys);
    const shared = s.propertyKeys.filter((k) => others.includes(k)).length;
    if (shared === s.propertyKeys.length) parts.push(shared > 1 ? "biens en commun" : "bien en commun");
    else parts.push(plural(s.propertyKeys.length, "bien"));
  }
  return parts.join(" · ");
}

/** Membres d'un foyer dans l'ordre des profils : la pastille pleine (1er
 *  profil) passe devant, comme dans la liste des profils. */
function foyerMembers(h: Household, profiles: Profile[]): Profile[] {
  return profiles.filter((p) => h.declarants.some((d) => d.profile_id === p.id));
}

const sameScope = (a: Scope, b: Scope) =>
  a.kind === b.kind && (a.kind === "foyer" ? a.householdId === (b as typeof a).householdId : a.id === (b as typeof a).id);

/** Contenu commun au popover (bureau) et à la feuille (téléphone). */
function ScopeOptions({ variant, onDone }: { variant: "popover" | "sheet"; onDone: () => void }) {
  const { scope, foyers, summaries, setScope, loadSummaries } = useScope();
  const { profiles, currency, addProfile } = useAppData();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Les nets des autres profils ne sont connus qu'une fois lus : on les
  // demande à l'ouverture, en arrière-plan.
  useEffect(() => { loadSummaries(); }, [loadSummaries]);

  const choose = (s: Scope) => {
    onDone();
    if (!sameScope(s, scope)) void setScope(s);
  };
  const go = (to: string) => { onDone(); navigate(to); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    setError(null);
    try {
      await addProfile(n);
      onDone();
    } catch {
      setError("Impossible d'ajouter le profil.");
    }
  };

  return (
    <>
      {foyers.map((h) => {
        const members = foyerMembers(h, profiles);
        const nets = members.map((m) => summaries[m.id]?.net);
        const net = nets.every((n) => n !== undefined) ? nets.reduce((a, b) => a! + b!, 0)! : null;
        const active = scope.kind === "foyer" && scope.householdId === h.id;
        return (
          <button
            key={`foyer-${h.id}`}
            type="button"
            role="menuitemradio"
            aria-checked={active}
            className={`scope-item${active ? " scope-item-on" : ""}`}
            onClick={() => choose({ kind: "foyer", householdId: h.id })}
          >
            <AvatarStack members={members} profiles={profiles} />
            <span className="scope-item-text">
              <b>Foyer {joinNames(members.map((m) => m.name))}</b>
              <small>Vue cumulée</small>
            </span>
            {net !== null && <Money value={net} currency={currency} className="scope-item-net" />}
            {active && <ShellIcon name="check" className="scope-item-check" />}
          </button>
        );
      })}
      {profiles.map((p, i) => {
        const active = scope.kind === "profile" && scope.id === p.id;
        const sub = profileSubtitle(p.id, summaries);
        const net = summaries[p.id]?.net;
        return (
          <button
            key={p.id}
            type="button"
            role="menuitemradio"
            aria-checked={active}
            className={`scope-item${active ? " scope-item-on" : ""}`}
            onClick={() => choose({ kind: "profile", id: p.id })}
          >
            <ScopeAvatar profile={p} solid={i === 0} />
            <span className="scope-item-text">
              <b>{p.name}</b>
              {sub && <small>{sub}</small>}
            </span>
            {net !== undefined && <Money value={net} currency={currency} className="scope-item-net" />}
            {active && <ShellIcon name="check" className="scope-item-check" />}
          </button>
        );
      })}
      <div className="scope-sep" role="separator" />
      <button type="button" role="menuitem" className="scope-act" onClick={() => go("/fiscalite")}>
        <ShellIcon name="users" size={18} />
        {variant === "sheet" ? "Foyer fiscal" : "Gérer le foyer fiscal"}
      </button>
      {variant === "sheet" && (
        <button type="button" role="menuitem" className="scope-act" onClick={() => go("/reglages")}>
          <ShellIcon name="settings" size={18} />
          Réglages
        </button>
      )}
      {adding ? (
        <form className="scope-add" onSubmit={submit}>
          <input
            autoFocus
            className="scope-add-input"
            aria-label="Prénom du nouveau profil"
            placeholder="Prénom"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setAdding(false); } }}
          />
          <button type="submit" className="btn-primary scope-add-ok" disabled={!name.trim()}>Ajouter</button>
          {error && <p className="scope-add-error" role="alert">{error}</p>}
        </form>
      ) : (
        <button type="button" role="menuitem" className="scope-act" onClick={() => setAdding(true)}>
          <ShellIcon name="plus" size={18} />
          Ajouter un profil
        </button>
      )}
    </>
  );
}

/** Flèches haut / bas entre les entrées du menu (la tabulation marche aussi). */
function onMenuKeys(e: ReactKeyboardEvent<HTMLDivElement>) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>("[role^='menuitem']")];
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next = e.key === "ArrowDown" ? items[(i + 1) % items.length] : items[(i - 1 + items.length) % items.length];
  next?.focus();
  e.preventDefault();
}

/** Libellé du périmètre affiché : « Camille & Sam » / « Foyer · vue cumulée ». */
function useScopeLabel(): { title: string; sub: string; members: Profile[] } {
  const { scope, members, summaries } = useScope();
  const { profiles } = useAppData();
  if (scope.kind === "foyer") {
    return { title: joinNames(members.map((m) => m.name)) || "Foyer", sub: "Foyer · vue cumulée", members };
  }
  const p = profiles.find((x) => x.id === scope.id);
  const s = summaries[scope.id];
  return { title: p?.name ?? "Profil", sub: s ? `Profil · ${plural(s.accounts, "compte")}` : "Profil", members: p ? [p] : [] };
}

/** Sélecteur de périmètre de la sidebar (bureau) : bouton + popover de 360 px. */
export function ScopeSwitcher() {
  const { chooserOpen, openChooser, closeChooser } = useScope();
  const { profiles } = useAppData();
  const label = useScopeLabel();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!chooserOpen) return;
    // Le focus va au périmètre actif (à défaut, à la 1re entrée).
    const menu = menuRef.current;
    (menu?.querySelector<HTMLElement>("[aria-checked='true']") ?? menu?.querySelector<HTMLElement>("[role^='menuitem']"))?.focus();
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) closeChooser();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { closeChooser(); triggerRef.current?.focus(); }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [chooserOpen, closeChooser]);

  return (
    <div className="scope-switcher" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`sb-scope${chooserOpen ? " sb-scope-open" : ""}`}
        aria-haspopup="menu"
        aria-expanded={chooserOpen}
        aria-label={`Périmètre : ${label.title}. Changer`}
        title={label.title}
        onClick={() => (chooserOpen ? closeChooser() : openChooser())}
      >
        <AvatarStack members={label.members} profiles={profiles} />
        <span className="sb-scope-text">
          <b>{label.title}</b>
          <small>{label.sub}</small>
        </span>
        <ShellIcon name="chevron-down" className="sb-scope-chev" />
      </button>
      {chooserOpen && (
        <div className="scope-pop" role="menu" aria-label="Afficher le patrimoine de" ref={menuRef} onKeyDown={onMenuKeys}>
          <div className="scope-title">Afficher le patrimoine de</div>
          <ScopeOptions variant="popover" onDone={closeChooser} />
        </div>
      )}
    </div>
  );
}

/** Pilule de périmètre de l'en-tête mobile, qui ouvre une feuille. */
export function ScopePill() {
  const { chooserOpen, openChooser, closeChooser, isFoyer } = useScope();
  const { profiles } = useAppData();
  const label = useScopeLabel();
  return (
    <>
      <button
        type="button"
        className="scope-pill"
        aria-haspopup="menu"
        aria-expanded={chooserOpen}
        aria-label={`Périmètre : ${label.title}. Changer`}
        onClick={openChooser}
      >
        <AvatarStack members={label.members} profiles={profiles} />
        <span className="scope-pill-label">{isFoyer ? "Foyer" : label.title}</span>
        <ShellIcon name="chevron-down" size={16} className="scope-pill-chev" />
      </button>
      <BottomSheet open={chooserOpen} onClose={closeChooser} label="Afficher le patrimoine de">
        <div className="scope-sheet" role="menu" aria-label="Afficher le patrimoine de" onKeyDown={onMenuKeys}>
          <div className="scope-sheet-title">Afficher le patrimoine de</div>
          <ScopeOptions variant="sheet" onDone={closeChooser} />
        </div>
      </BottomSheet>
    </>
  );
}
