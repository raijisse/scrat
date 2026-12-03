import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { usePrivacy } from "../PrivacyContext";
import { joinNames, splitScopedId, useScope, useWriteProfile } from "../ScopeContext";
import { useTheme } from "../utils/theme";
import { ShellIcon, type ShellIconName } from "./shell/ShellIcon";
import { accountPath, patrimoinePath, propertyPath, type PatrimoineGroup } from "./shell/routes";
import "./SearchPalette.css";

export type AddAccountSection = "investissements" | "livrets" | "crypto";

interface Props {
  open: boolean;
  onClose: () => void;
  /** Ouvre le formulaire de création de compte (monté par le shell). */
  onAddAccount?: (section: AddAccountSection) => void;
}

type Kind = "page" | "compte" | "position" | "bien" | "action" | "périmètre";

interface PaletteItem {
  id: string;
  icon: ShellIconName;
  label: string;
  kind: Kind;
  /** Aller à une route… */
  to?: string;
  /** …ou exécuter une action. */
  run?: () => void;
  /** Montré sans saisie (sinon seulement quand la requête le trouve). */
  pinned?: boolean;
  /** En foyer : prénom du titulaire, affiché après le type et cherché. */
  owner?: string;
  /** Le prénom seul ne suffit pas à le trouver (« Opération · … » : sinon
   *  « sam » listerait une opération par compte de Sam). */
  needsLabel?: boolean;
  /** Texte de la colonne de type, s'il diffère de « type · titulaire ». */
  tag?: string;
}

const PAGES: PaletteItem[] = [
  { id: "page-accueil", icon: "home", label: "Accueil", kind: "page", to: "/", pinned: true },
  { id: "page-patrimoine", icon: "layers", label: "Patrimoine", kind: "page", to: "/patrimoine", pinned: true },
  { id: "page-marches", icon: "market", label: "Marchés", kind: "page", to: "/marches", pinned: true },
  { id: "page-objectifs", icon: "target", label: "Objectifs", kind: "page", to: "/objectifs", pinned: true },
  { id: "page-fiscalite", icon: "fiscal", label: "Fiscalité & foyer", kind: "page", to: "/fiscalite", pinned: true },
  // Épinglée : au téléphone, la recherche est sa seule porte (les onglets sont pris).
  { id: "page-abonnements", icon: "calendar", label: "Abonnements", kind: "page", to: "/abonnements", pinned: true },
  { id: "page-reglages", icon: "settings", label: "Réglages", kind: "page", to: "/reglages", pinned: true },
];

const GROUPS: [PatrimoineGroup, string][] = [
  ["livrets", "Épargne réglementée"],
  ["bourse", "Bourse"],
  ["av", "Assurance-vie"],
  ["retraite", "Retraite & épargne salariale"],
  ["crypto", "Crypto"],
  ["immo", "Immobilier"],
];

const MAX_RESULTS = 8;

/** Minuscules + suppression des accents : « Épargne » → « epargne ». */
function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

/** Chaque mot de la requête doit se trouver dans le libellé ou le prénom
 *  du titulaire (« livret sam »). « label » : tous dans le libellé seul,
 *  ces résultats passent devant. */
function matchOf(item: PaletteItem, words: string[]): "label" | "owner" | null {
  const label = fold(item.label);
  if (words.every((w) => label.includes(w))) return "label";
  const owner = item.owner ? fold(item.owner) : "";
  if (!words.every((w) => label.includes(w) || owner.includes(w))) return null;
  if (item.needsLabel && !words.some((w) => label.includes(w))) return null;
  return "owner";
}

/**
 * Palette ⌘K : aller à une page, un compte, une position (→ sa fiche
 * compte), un bien, ou lancer une action (faire le point, ajouter un compte,
 * thème, confidentialité, périmètre). Sans saisie : pages et actions.
 */
export function SearchPalette({ open, onClose, onAddAccount }: Props) {
  const { accounts, allPositions, properties, profiles } = useAppData();
  const { foyers, isFoyer, setScope, openChooser } = useScope();
  const write = useWriteProfile();
  const { hidden, toggle: togglePrivacy } = usePrivacy();
  const [theme, setTheme] = useTheme();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);

  const actions = useMemo<PaletteItem[]>(() => {
    // En foyer, « ajouter » n'a pas de destinataire : on ouvre le choix du profil.
    const add = (section: AddAccountSection) => () => {
      if (write.canWrite) onAddAccount?.(section);
      else if (write.reason === "foyer") write.chooseProfile();
    };
    const name = (id: string) => profiles.find((p) => p.id === id)?.name ?? id;
    return [
      { id: "action-point", icon: "point", label: "Faire le point", kind: "action", to: "/point", pinned: true },
      ...(onAddAccount ? ([
        { id: "action-add-invest", icon: "plus", label: "Ajouter un compte : placement (PEA, CTO, AV, PER…)", kind: "action", run: add("investissements"), pinned: true },
        { id: "action-add-livret", icon: "plus", label: "Ajouter un compte : livret", kind: "action", run: add("livrets") },
        { id: "action-add-crypto", icon: "plus", label: "Ajouter un compte : crypto", kind: "action", run: add("crypto") },
      ] satisfies PaletteItem[]) : []),
      {
        id: "action-theme", icon: theme === "geek" ? "sun" : "moon", kind: "action", pinned: true,
        label: theme === "geek" ? "Passer en thème clair" : "Passer en thème sombre",
        run: () => setTheme(theme === "geek" ? "halo" : "geek"),
      },
      {
        id: "action-privacy", icon: hidden ? "eye" : "eye-off", kind: "action", pinned: true,
        label: hidden ? "Afficher les montants" : "Masquer les montants (mode confidentialité)",
        run: togglePrivacy,
      },
      { id: "action-scope", icon: "users", label: "Changer de périmètre…", kind: "action", run: openChooser, pinned: true },
      ...foyers.map((h): PaletteItem => ({
        id: `scope-foyer-${h.id}`, icon: "users", kind: "périmètre",
        label: `Afficher le foyer ${joinNames(h.declarants.map((d) => name(d.profile_id)))}`,
        run: () => { void setScope({ kind: "foyer", householdId: h.id }); },
      })),
      ...profiles.map((p): PaletteItem => ({
        id: `scope-profile-${p.id}`, icon: "users", kind: "périmètre", label: `Afficher le profil de ${p.name}`,
        run: () => { void setScope({ kind: "profile", id: p.id }); },
      })),
    ];
  }, [write, onAddAccount, theme, setTheme, hidden, togglePrivacy, openChooser, foyers, profiles, setScope]);

  // Saisir une opération : en foyer, la fiche vise le titulaire (writeTo) ;
  // en lecture seule ou hors ligne, rien à proposer.
  const canOperate = write.canWrite || write.reason === "foyer";

  const items = useMemo<PaletteItem[]>(() => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (words.length === 0) return [...PAGES, ...actions].filter((i) => i.pinned);
    // En foyer, deux « Livret A » se distinguent par leur titulaire (id préfixé).
    const ownerOf = (id: string) => {
      if (!isFoyer) return undefined;
      const pid = splitScopedId(id)?.profileId;
      return pid ? profiles.find((p) => p.id === pid)?.name ?? pid : undefined;
    };
    const all: PaletteItem[] = [
      ...accounts.flatMap((a): PaletteItem[] => {
        const owner = ownerOf(a.id);
        const account: PaletteItem = { id: `compte-${a.id}`, icon: "layers", label: a.label, kind: "compte", owner, to: accountPath(a.id) };
        if (!canOperate) return [account];
        return [account, {
          // Le libellé dit déjà l'action : au téléphone, le titulaire seul laisse
          // la place au nom du compte.
          id: `operation-${a.id}`, icon: "plus", label: `Opération · ${a.label}`, kind: "action", owner, tag: owner, needsLabel: true,
          to: accountPath(a.id, { action: "operation" }),
        }];
      }),
      // Une position ouvre la fiche du compte qui la porte (ux-d17), sur la
      // feuille de la ligne.
      ...allPositions.filter((p) => p.shares > 0).map((p): PaletteItem => ({
        id: `position-${p.id}`, icon: "layers", label: `${p.ticker} — ${p.label}`, kind: "position", owner: ownerOf(p.id),
        to: accountPath(p.account_id, { position: p.id }),
      })),
      ...properties.map((p): PaletteItem => ({
        id: `bien-${p.id}`, icon: "home", label: p.label, kind: "bien", owner: ownerOf(p.id), to: propertyPath(p.id),
      })),
      ...PAGES,
      ...GROUPS.map(([groupe, label]): PaletteItem => ({
        id: `groupe-${groupe}`, icon: "layers", label, kind: "page", to: patrimoinePath({ groupe }),
      })),
      ...actions,
    ];
    const matched = all.map((item) => ({ item, match: matchOf(item, words) }));
    return [
      ...matched.filter((m) => m.match === "label"),
      ...matched.filter((m) => m.match === "owner"),
    ].map((m) => m.item).slice(0, MAX_RESULTS);
  }, [query, accounts, allPositions, properties, actions, isFoyer, profiles, canOperate]);

  // Fix #1+#2: derive clamped index synchronously to avoid stale-index frame.
  const clampedSelected = items.length === 0 ? 0 : Math.min(selected, items.length - 1);

  // Réinitialise la saisie à chaque ouverture.
  useEffect(() => {
    if (open) {
      setQuery("");
      setSelected(0);
    }
  }, [open]);

  // La sélection repart en haut quand la requête change.
  useEffect(() => { setSelected(0); }, [query]);

  // Escape au niveau du document : marche aussi quand le focus est sur un résultat.
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [open, onClose]);

  if (!open) return null;

  const go = (item: PaletteItem) => {
    onClose();
    if (item.to) navigate(item.to);
    else item.run?.();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (items.length > 0) setSelected((s) => Math.min(s + 1, items.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length > 0) setSelected((s) => Math.max(s - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (items[clampedSelected]) go(items[clampedSelected]);
    } else if (e.key === "Escape") {
      onClose();
    }
  };

  // Pas d'aria-hidden sur le fond, contrairement aux fonds de modale : ce div
  // CONTIENT la palette. Le masquer masquerait l'input et les options — les
  // tests SearchPalette le prouvent (role="combobox" devient introuvable).
  return (
    <div className="palette-backdrop" data-testid="palette-backdrop" onClick={onClose}>
      <div
        className="palette"
        role="dialog"
        aria-label="Aller à"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="palette-input-row">
          <span className="palette-loupe"><ShellIcon name="search" size={18} /></span>
          <input
            className="palette-input"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-haspopup="listbox"
            aria-autocomplete="list"
            aria-activedescendant={items[clampedSelected]?.id}
            placeholder="Compte, position, page, action…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            autoFocus
          />
          <kbd>esc</kbd>
        </div>
        <div className="palette-results" id="palette-results" role="listbox">
          {items.length === 0 && <div className="palette-empty">Aucun résultat</div>}
          {items.map((item, i) => (
            <button
              key={item.id}
              id={item.id}
              type="button"
              role="option"
              aria-selected={i === clampedSelected}
              className={`palette-result${i === clampedSelected ? " palette-result-active" : ""}`}
              onClick={() => go(item)}
              onMouseEnter={() => setSelected(i)}
            >
              <span className="palette-icon"><ShellIcon name={item.icon} size={16} /></span>
              <span className="palette-label">{item.label}</span>
              <span className="palette-kind">{item.tag ?? (item.owner ? `${item.kind} · ${item.owner}` : item.kind)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
