import { useNavigate } from "react-router-dom";
import { useScope, useWriteProfile } from "../../ScopeContext";
import { Avatar, Glyph, Sheet, type GlyphName } from "../ui";
import "./AddAccountSheet.css";

export type AddSection = "investissements" | "livrets" | "crypto";

const KINDS: { section: AddSection; icon: GlyphName; title: string; sub: string }[] = [
  { section: "livrets", icon: "layers", title: "Livret ou épargne réglementée", sub: "Livret A, LDDS, LEP, PEL…" },
  { section: "investissements", icon: "trend", title: "Placement", sub: "PEA, compte-titres, assurance-vie, PER, PEE" },
  { section: "crypto", icon: "btc", title: "Crypto", sub: "Un portefeuille ou une plateforme" },
];

/**
 * « Ajouter un compte » depuis l'accueil. Une écriture vise un profil : en
 * foyer, la feuille demande d'abord à qui appartient le compte (« Choisir le
 * profil »), puis propose les types une fois le profil ouvert.
 */
export function AddAccountSheet({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (s: AddSection) => void }) {
  const write = useWriteProfile();
  const { members } = useScope();
  const navigate = useNavigate();
  const foyer = write.reason === "foyer";

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Ajouter un compte"
      description={foyer ? "Un compte appartient à une personne : à qui est-il ?" : "Quel type de compte ?"}
    >
      <ul className="aas-list">
        {foyer
          ? members.map((m, i) => (
              <li key={m.id}>
                <button type="button" className="aas-item" onClick={() => write.chooseProfile(m.id)}>
                  <Avatar name={m.name} size={40} variant={i % 2 === 0 ? "solid" : "soft"} />
                  <span className="aas-text">
                    <b>{m.name}</b>
                    <small>{write.chooseLabel}</small>
                  </span>
                  <Glyph name="right" size={18} className="aas-chev" />
                </button>
              </li>
            ))
          : KINDS.map((k) => (
              <li key={k.section}>
                <button
                  type="button"
                  className="aas-item"
                  disabled={!write.canWrite}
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
                    <small>{k.sub}</small>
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
              navigate("/reglages");
            }}
          >
            <span className="aas-ic" aria-hidden="true">
              <Glyph name="upload" size={20} />
            </span>
            <span className="aas-text">
              <b>Importer un CSV</b>
              <small>Un historique d'opérations, depuis les Réglages</small>
            </span>
            <Glyph name="right" size={18} className="aas-chev" />
          </button>
        </li>
      </ul>
    </Sheet>
  );
}
