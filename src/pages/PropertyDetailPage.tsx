import { Navigate, useParams } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { patrimoinePath } from "../components/shell/routes";
import "./StubPages.css";

/**
 * STUB du shell : la route /patrimoine/biens/:propertyId existe. La fiche
 * bien (valeur estimée hachurée, CRD, quote-part) la remplace. Montée sous
 * DataRoute : les données sont là quand on décide qu'un bien n'existe pas.
 */
export function PropertyDetailPage() {
  const { propertyId = "" } = useParams();
  const { properties } = useAppData();
  const property = properties.find((p) => p.id === propertyId);
  if (!property) return <Navigate to={patrimoinePath({ groupe: "immo" })} replace />;
  return (
    <div className="stub-page">
      <header className="stub-head">
        <div className="stub-eyebrow">Bien immobilier</div>
        <h1>{property.label}</h1>
      </header>
    </div>
  );
}
