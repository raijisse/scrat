import { useState } from "react";
import { invoke } from "../../invoke-adapter";
import { useAppData } from "../../AppDataContext";
import { downloadJson, readFileText, todayStamp } from "../../utils/fileIO";
import { CsvImportWizard } from "./CsvImportWizard";
import "./settings-panels.css";

interface BundleSummary {
  bundle: unknown;
  profiles: string[];
  exportedAt: string | null;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Lecture rapide d'un fichier de sauvegarde pour le résumer avant de
 *  restaurer. La validation complète (et le refus d'un fichier plus récent)
 *  est faite par le serveur. */
function summarize(text: string): BundleSummary {
  let bundle: unknown;
  try {
    bundle = JSON.parse(text);
  } catch {
    throw new Error("Fichier illisible : ce n'est pas un fichier JSON.");
  }
  const b = bundle as { format?: unknown; profiles?: { name?: unknown }[]; exported_at?: unknown };
  if (b?.format !== "scrat-export" || !Array.isArray(b.profiles)) {
    throw new Error("Ce fichier n'est pas une sauvegarde Scrat (exportée depuis Réglages › Données).");
  }
  return {
    bundle,
    profiles: b.profiles.map((p) => String(p?.name ?? "?")),
    exportedAt: typeof b.exported_at === "string" ? b.exported_at.slice(0, 10) : null,
  };
}

/** Réglages › Données : télécharger une sauvegarde complète, restaurer une
 *  sauvegarde, importer des opérations en CSV. Composant autonome monté tel
 *  quel dans SettingsPage. */
export function DataSettings() {
  const { refreshProfiles, reload } = useAppData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<BundleSummary | null>(null);
  const [understood, setUnderstood] = useState(false);

  const exportAll = async () => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const bundle = await invoke<unknown>("export_data");
      downloadJson(`scrat-sauvegarde-${todayStamp()}.json`, bundle);
      setNotice("Sauvegarde téléchargée. Garde-la en lieu sûr : elle contient tout ton patrimoine.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const pickBackup = async (file: File | undefined) => {
    setError(null); setNotice(null); setUnderstood(false);
    if (!file) return;
    try {
      setPending(summarize(await readFileText(file)));
    } catch (e) {
      setPending(null);
      setError(errorText(e));
    }
  };

  const restore = async () => {
    if (!pending) return;
    setBusy(true); setError(null);
    try {
      const res = await invoke<{ profiles: number; backup: string }>("import_data", { bundle: pending.bundle });
      setPending(null);
      setNotice(`Restauration faite : ${res.profiles} profil${res.profiles > 1 ? "s" : ""}. L'état précédent est conservé sur le serveur dans ${res.backup}.`);
      await refreshProfiles();
      await reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="settings-card data-settings" aria-labelledby="data-settings-title">
      <h2 className="settings-section-title" id="data-settings-title">Données</h2>

      <div className="settings-row">
        <span className="settings-label">Sauvegarde complète</span>
        <span className="data-actions">
          <button type="button" className="settings-seg" disabled={busy} onClick={exportAll}>Exporter</button>
          <label className="settings-seg data-restore-label">
            Restaurer…
            <input
              type="file" accept="application/json,.json" hidden disabled={busy}
              aria-label="Fichier de sauvegarde à restaurer"
              onChange={(e) => { pickBackup(e.target.files?.[0]); e.target.value = ""; }}
            />
          </label>
        </span>
      </div>
      <p className="settings-hint">
        Un fichier JSON avec tous les profils, comptes, opérations et foyers. Il ne contient ni ton code d'accès ni
        les liens de partage.
      </p>

      {pending && (
        <div className="profiles-panel profiles-panel-danger">
          <p className="profiles-warning">
            Sauvegarde {pending.exportedAt ? `du ${pending.exportedAt} ` : ""}avec {pending.profiles.length} profil
            {pending.profiles.length > 1 ? "s" : ""} : {pending.profiles.join(", ")}.
          </p>
          <p className="profiles-warning">
            La restauration <b>remplace</b> tous les profils, comptes et foyers de ce serveur par ceux du fichier.
            L'état actuel est d'abord copié sur le serveur (dossier <code>_backups/</code>).
          </p>
          <label className="data-check">
            <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
            <span>J'ai compris, remplacer les données actuelles</span>
          </label>
          <span className="data-actions">
            <button type="button" className="settings-seg profiles-danger" disabled={busy || !understood} onClick={restore}>
              Restaurer cette sauvegarde
            </button>
            <button type="button" className="settings-seg" disabled={busy} onClick={() => setPending(null)}>Annuler</button>
          </span>
        </div>
      )}

      <CsvImportWizard />

      {error && <p className="settings-hint settings-hint-error" role="alert">{error}</p>}
      {notice && <p className="settings-hint settings-hint-ok" role="status">{notice}</p>}
    </section>
  );
}
