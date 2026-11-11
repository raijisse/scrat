import { useScope } from "../ScopeContext";
import { PointFlow } from "../components/point/PointFlow";

/**
 * /point — « Faire le point » pas à pas (maquettes 6a–6d). En foyer, les
 * comptes des deux profils s'enchaînent ; changer de périmètre repart de
 * l'intro (les étapes dépendent du périmètre).
 */
export function FaireLePointPage() {
  const { scope } = useScope();
  const key = scope.kind === "foyer" ? `foyer:${scope.householdId}` : `profil:${scope.id}`;
  return <PointFlow key={key} />;
}
