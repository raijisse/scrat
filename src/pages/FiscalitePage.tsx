import { useAppData } from "../AppDataContext";
import { joinNames, useScope } from "../ScopeContext";
import "./StubPages.css";

/**
 * STUB du shell : la route /fiscalite existe et nomme le foyer. La page
 * Fiscalité & foyer (KPI, plafonds, PER, échéancier, parts) la remplace.
 */
export function FiscalitePage() {
  const { households, profiles } = useAppData();
  const { household } = useScope();
  const shown = household ? [household] : households;
  const name = (id: string) => profiles.find((p) => p.id === id)?.name ?? id;
  return (
    <div className="stub-page">
      <header className="stub-head">
        <div className="stub-eyebrow">
          {shown[0] ? `${joinNames(shown[0].declarants.map((d) => name(d.profile_id)))} · ${shown[0].parts} parts` : "Aucun foyer fiscal"}
        </div>
        <h1>Fiscalité &amp; foyer</h1>
      </header>
    </div>
  );
}
