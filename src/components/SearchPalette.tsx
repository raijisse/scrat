import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import "./SearchPalette.css";
import { Icon } from "./icons/Icon";

interface Props {
  open: boolean;
  onClose: () => void;
}

interface PaletteItem {
  id: string;
  icon: string;
  label: string;
  kind: "page" | "compte" | "position" | "bien";
  to: string;
}

const PAGE_ITEMS: PaletteItem[] = [
  { id: "page-dashboard", icon: "◆", label: "Dashboard", kind: "page", to: "/" },
  { id: "page-investissements", icon: "≡", label: "Actions & Fonds", kind: "page", to: "/investissements" },
  { id: "page-livrets", icon: "▣", label: "Livrets", kind: "page", to: "/livrets" },
  { id: "page-immobilier", icon: "⌂", label: "Immobilier", kind: "page", to: "/immobilier" },
  { id: "page-objectifs", icon: "◎", label: "Objectifs", kind: "page", to: "/objectifs" },
];

const MAX_RESULTS = 8;

/** Minuscules + suppression des accents : « Épargne » → « epargne ». */
function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

export function SearchPalette({ open, onClose }: Props) {
  const { accounts, allPositions, properties } = useAppData();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);

  const items = useMemo<PaletteItem[]>(() => {
    const q = fold(query.trim());
    if (!q) return PAGE_ITEMS;
    const all: PaletteItem[] = [
      ...accounts.map((a): PaletteItem => ({
        id: `compte-${a.id}`, icon: "▣", label: a.label, kind: "compte", to: `/comptes/${a.id}`,
      })),
      ...allPositions.map((p): PaletteItem => ({
        id: `position-${p.id}`, icon: "≡", label: `${p.ticker} — ${p.label}`, kind: "position", to: "/investissements",
      })),
      ...properties.map((p): PaletteItem => ({
        id: `bien-${p.id}`, icon: "⌂", label: p.label, kind: "bien", to: "/immobilier",
      })),
      ...PAGE_ITEMS,
    ];
    return all.filter((item) => fold(item.label).includes(q)).slice(0, MAX_RESULTS);
  }, [query, accounts, allPositions, properties]);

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

  // Fix #3: document-level Escape handler so Escape works even when focus is on a result button.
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
    navigate(item.to);
    onClose();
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
          <span className="palette-loupe"><Icon name="search" /></span>
          <input
            className="palette-input"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-haspopup="listbox"
            aria-autocomplete="list"
            aria-activedescendant={items[clampedSelected]?.id}
            placeholder="Compte, position, bien, page…"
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
              <span className="palette-icon">{item.icon}</span>
              <span className="palette-label">{item.label}</span>
              <span className="palette-kind">{item.kind}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
