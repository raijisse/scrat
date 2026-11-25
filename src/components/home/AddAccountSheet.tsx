import { useNavigate } from "react-router-dom";
import { useWriteProfile } from "../../ScopeContext";
import { Glyph, Sheet, type GlyphName } from "../ui";
import { reglagesPath } from "../shell/routes";
import "./AddAccountSheet.css";

export type AddSection = "investissements" | "livrets" | "crypto";

const KINDS: { section: AddSection; icon: GlyphName; title: string; sub: string }[] = [
  { section: "livrets", icon: "layers", title: "Livret ou épargne réglementée", sub: "Livret A, LDDS, LEP, PEL…" },
  { section: "investissements", icon: "trend", title: "Placement", sub: "PEA, compte-titres, assurance-vie, PER, PEE" },
  { section: "crypto", icon: "btc", title: "Crypto", sub: "" },
];

/**
 * « Ajouter un compte » depuis l'accueil. En foyer aussi : le formulaire qui
 * suit demande le titulaire et crée le compte chez lui, sans quitter le foyer.
 */
export function AddAccountSheet({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (s: AddSection) => void }) {
  const write = useWriteProfile();
  const navigate = useNavigate();

  return (
    <Sheet open={open} onClose={onClose} title="Ajouter un compte">
      <ul className="aas-list">
        {KINDS.map((k) => (
          <li key={k.section}>
            <button
              type="button"
              className="aas-item"
              disabled={write.blocked}
              onClick={() => {
                onClose();
                onPick(k.section);
              }}
            >
              <span className="aas-ic" aria-hidden="true">
                <Glyph name={k.icon} size={20} />
              </span>
              <span className="aas-text">
                <b>{k.title}</b>
                {k.sub && <small>{k.sub}</small>}
              </span>
              <Glyph name="right" size={18} className="aas-chev" />
            </button>
          </li>
        ))}
        <li>
          <button
            type="button"
            className="aas-item"
            onClick={() => {
              onClose();
              navigate(reglagesPath("donnees"));
            }}
          >
            <span className="aas-ic" aria-hidden="true">
              <Glyph name="upload" size={20} />
            </span>
            <span className="aas-text">
              <b>Importer un CSV</b>
              <small>Depuis les Réglages</small>
            </span>
            <Glyph name="right" size={18} className="aas-chev" />
          </button>
        </li>
      </ul>
    </Sheet>
  );
}
