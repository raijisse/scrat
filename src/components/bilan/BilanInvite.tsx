import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useAppData } from "../../AppDataContext";
import { Glyph } from "../ui";
import { todayLocalIso } from "../../utils/dates";
import { januaryBilanYear } from "../../utils/bilan";
import "./BilanInvite.css";

/**
 * L'entrée du bilan dans le point : en janvier seulement, un bandeau en haut
 * de l'intro qui ouvre « Bilan <année écoulée> ». Hors janvier, rien (le
 * bilan reste ouvrable par son adresse, #/bilan/:annee).
 */
export function BilanInvite() {
  const { history, everLoaded } = useAppData();
  const year = useMemo(() => (everLoaded ? januaryBilanYear(todayLocalIso(), history) : null), [everLoaded, history]);
  if (year == null) return null;
  return (
    <Link to={`/bilan/${year}`} className="bl-invite">
      <span className="bl-invite-ic" aria-hidden="true">
        <Glyph name="spark" size={16} />
      </span>
      <span className="bl-invite-text">Bilan {year}</span>
      <Glyph name="right" size={16} className="bl-invite-chev" />
    </Link>
  );
}
