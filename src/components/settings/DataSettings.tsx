import { useState } from "react";
import { invoke } from "../../invoke-adapter";
import { useAppData } from "../../AppDataContext";
import { downloadJson, readFileText, todayStamp } from "../../utils/fileIO";
import { useOffline } from "../../utils/offline";
import { Button, Card, CardHeader } from "../ui";
import { REGLAGES_CARD } from "../shell/routes";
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

/** Ce que la restauration a écarté (saisie d'un compte disparu…). */
interface Dropped {
  profile: string;
  kind: string;
  date: string;
}

interface ImportResult {
  profiles: number;
  backup: string;
  dropped?: Dropped[];
}

const MAX_DROPPED_SHOWN = 5;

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
  const [dropped, setDropped] = useState<Dropped[]>([]);
  const [pending, setPending] = useState<BundleSummary | null>(null);
  const [understood, setUnderstood] = useState(false);
  const locked = busy || offline;

  const exportAll = async () => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const bundle = await invoke<unknown>("export_data");
      downloadJson(`scrat-sauvegarde-${todayStamp()}.json`, bundle);
      setNotice("Sauvegarde téléchargée : garde-la en lieu sûr.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const pickBackup = async (file: File | undefined) => {
    setError(null); setNotice(null); setDropped([]); setUnderstood(false);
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
    setBusy(true); setError(null); setDropped([]);
    try {
      const res = await invoke<ImportResult>("import_data", { bundle: pending.bundle });
      setPending(null);
      setNotice(`Restauration faite : ${res.profiles} profil${res.profiles > 1 ? "s" : ""}. L'état précédent est conservé sur le serveur dans ${res.backup}.`);
      setDropped(res.dropped ?? []);
      await refreshProfiles();
      await reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card id={REGLAGES_CARD.donnees} aria-labelledby="data-settings-title">
      <CardHeader title={<span id="data-settings-title">Données</span>} />

      <SettingRow
        label="Sauvegarde complète"
        desc="Sans les codes d'accès."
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
      {dropped.length > 0 && (
        <div className="set-ok">
          {dropped.length} élément{dropped.length > 1 ? "s" : ""} écarté{dropped.length > 1 ? "s" : ""} : compte, bien
          ou profil absent.
          <ul>
            {dropped.slice(0, MAX_DROPPED_SHOWN).map((d, i) => (
              <li key={i}>{d.profile} · {d.kind} · {d.date}</li>
            ))}
            {dropped.length > MAX_DROPPED_SHOWN && <li>et {dropped.length - MAX_DROPPED_SHOWN} autre(s)</li>}
          </ul>
        </div>
      )}
    </Card>
  );
}
