import { useState } from "react";
import { invoke } from "../../invoke-adapter";
import { useAppData } from "../../AppDataContext";
import { downloadJson, readFileText, todayStamp } from "../../utils/fileIO";
import { useOffline } from "../../utils/offline";
import { Button, Card, CardHeader } from "../ui";
import { Check } from "./Field";
import { CsvImportWizard } from "./CsvImportWizard";
import { SettingRow } from "./SettingRow";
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
 *  sauvegarde, importer des opérations en CSV. */
export function DataSettings() {
  const { refreshProfiles, reload } = useAppData();
  const offline = useOffline();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<BundleSummary | null>(null);
  const [understood, setUnderstood] = useState(false);
  const locked = busy || offline;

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
    <Card aria-labelledby="data-settings-title">
      <CardHeader title={<span id="data-settings-title">Données</span>} sub="Sauvegarder, restaurer, importer." />

      <SettingRow
        label="Sauvegarde complète"
        desc="Un fichier JSON avec tous les profils, comptes, opérations et foyers. Il ne contient ni ton code d'accès ni les liens de partage."
      >
        <Button variant="secondary" icon="download" disabled={locked} onClick={exportAll}>Exporter</Button>
        <label className="btn-secondary ui-btn set-file">
          Restaurer…
          <input
            type="file" accept="application/json,.json" hidden disabled={locked}
            aria-label="Fichier de sauvegarde à restaurer"
            onChange={(e) => { pickBackup(e.target.files?.[0]); e.target.value = ""; }}
          />
        </label>
      </SettingRow>

      {pending && (
        <div className="set-panel set-panel--danger">
          <p>
            Sauvegarde {pending.exportedAt ? `du ${pending.exportedAt} ` : ""}avec {pending.profiles.length} profil
            {pending.profiles.length > 1 ? "s" : ""} : {pending.profiles.join(", ")}.
          </p>
          <p>
            La restauration <b>remplace</b> tous les profils, comptes et foyers de ce serveur par ceux du fichier.
            L'état actuel est d'abord copié sur le serveur (dossier <code>_backups/</code>).
          </p>
          <Check checked={understood} onChange={setUnderstood}>J'ai compris, remplacer les données actuelles</Check>
          <span className="set-actions">
            <Button variant="danger" disabled={locked || !understood} onClick={restore}>
              Restaurer cette sauvegarde
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setPending(null)}>Annuler</Button>
          </span>
        </div>
      )}

      <CsvImportWizard />

      {error && <p className="set-error" role="alert">{error}</p>}
      {notice && <p className="set-ok" role="status">{notice}</p>}
    </Card>
  );
}
