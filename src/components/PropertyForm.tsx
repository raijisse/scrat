import { useState, useEffect } from "react";
import { invoke } from "../invoke-adapter";
import type { Property } from "../types";
import { todayLocalIso } from "../utils/dates";
import "./PropertyForm.css";

interface Props {
  properties: Property[];
  onUpdated: () => void;
  /** Mode initial — permet d'ouvrir directement en « Mise à jour » depuis une carte. */
  initialMode?: "update" | "new";
  /** Bien présélectionné dans le mode « Mise à jour ». */
  initialPropertyId?: string;
}

export function PropertyForm({ properties, onUpdated, initialMode, initialPropertyId }: Props) {
  const today = todayLocalIso();
  const [mode, setMode] = useState<"update" | "new">(initialMode ?? (properties.length > 0 ? "update" : "new"));
  const [propertyId, setPropertyId] = useState(initialPropertyId ?? properties[0]?.id ?? "");
  const [date, setDate] = useState(today);
  const [estimatedValue, setEstimatedValue] = useState("");
  const [crd, setCrd] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [purchasePrice, setPurchasePrice] = useState("");
  const [share, setShare] = useState("100");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (properties.length > 0 && !propertyId) {
      setPropertyId(properties[0].id);
      setMode("update");
    }
    if (properties.length === 0) {
      setMode("new");
    }
  }, [properties]);

  const handleSubmitUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!propertyId || !estimatedValue || !crd) return;
    setSubmitting(true);
    try {
      await invoke("add_property_update", {
        propertyId,
        date,
        estimatedValue: parseFloat(estimatedValue),
        crd: parseFloat(crd),
      });
      setEstimatedValue("");
      setCrd("");
      onUpdated();
    } catch (err) {
      console.error("Failed to add property update:", err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitNew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel || !purchasePrice || !share) return;
    setSubmitting(true);
    try {
      await invoke("add_property", {
        label: newLabel,
        purchasePrice: parseFloat(purchasePrice),
        share: parseFloat(share) / 100,
      });
      setNewLabel("");
      setPurchasePrice("");
      setShare("100");
      setMode("update");
      onUpdated();
    } catch (err) {
      console.error("Failed to add property:", err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="property-form">
      <div className="pf-mode-toggle">
        {properties.length > 0 && (
          <button
            className={`pf-toggle ${mode === "update" ? "pf-toggle-active" : ""}`}
            onClick={() => setMode("update")}
          >
            Mise à jour
          </button>
        )}
        <button
          className={`pf-toggle ${mode === "new" ? "pf-toggle-active" : ""}`}
          onClick={() => setMode("new")}
        >
          + Nouveau bien
        </button>
      </div>

      {mode === "update" && properties.length > 0 ? (
        <form className="form-row" onSubmit={handleSubmitUpdate}>
          <label className="form-field">
            <span className="form-label">Bien</span>
            <select
              value={propertyId}
              onChange={(e) => setPropertyId(e.target.value)}
              className="form-input"
            >
              {properties.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </label>
          <label className="form-field">
            <span className="form-label">Date</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="form-input" />
          </label>
          <label className="form-field">
            <span className="form-label">Valeur estimée</span>
            <input type="number" step="1" placeholder="320000" value={estimatedValue} onChange={(e) => setEstimatedValue(e.target.value)} className="form-input" required />
          </label>
          <label className="form-field">
            <span className="form-label">CRD</span>
            <input type="number" step="1" placeholder="245000" value={crd} onChange={(e) => setCrd(e.target.value)} className="form-input" required />
          </label>
          <button type="submit" className="form-submit" disabled={submitting}>
            {submitting ? "..." : "ENREGISTRER"}
          </button>
        </form>
      ) : (
        <form className="form-row" onSubmit={handleSubmitNew}>
          <label className="form-field">
            <span className="form-label">Nom du bien</span>
            <input type="text" placeholder="Résidence principale" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} className="form-input" required />
          </label>
          <label className="form-field">
            <span className="form-label">Prix d'achat</span>
            <input type="number" step="1" placeholder="290000" value={purchasePrice} onChange={(e) => setPurchasePrice(e.target.value)} className="form-input" required />
          </label>
          <label className="form-field">
            <span className="form-label">Ma part (%)</span>
            <input type="number" step="1" min="1" max="100" placeholder="55" value={share} onChange={(e) => setShare(e.target.value)} className="form-input" required />
          </label>
          <button type="submit" className="form-submit" disabled={submitting}>
            {submitting ? "..." : "CRÉER"}
          </button>
        </form>
      )}
    </div>
  );
}
