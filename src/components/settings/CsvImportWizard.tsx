import { useMemo, useState } from "react";
import { invoke } from "../../invoke-adapter";
import { useAppData } from "../../AppDataContext";
import { useWriteProfile } from "../../ScopeContext";
import { useMoney } from "../../utils/money";
import { downloadText, readFileText } from "../../utils/fileIO";
import { todayLocalIso } from "../../utils/dates";
import {
  csvTemplate, guessAccountKind, investValueAt, isNewAccount, NEW_ACCOUNT, openingValue, parseOperationsCsv,
  planImport, suggestAccountMapping, type CsvOperation, type InvestAt, type PlanStatus,
} from "../../utils/csvImport";
import { ACCOUNT_KINDS, accountPayload } from "../onboarding/QuickAccountForm";
import type { Account } from "../../types";
import { Button, InfoTip } from "../ui";
import { SettingRow } from "./SettingRow";
import "./settings-panels.css";

const STATUS_LABEL: Record<PlanStatus, string> = { ok: "à importer", duplicate: "doublon", ignored: "ignorée" };
const PREVIEW_MAX = 200;

/** Import CSV d'opérations en 2 étapes : fichier → aperçu + correspondance
 *  des comptes → import (une seule écriture côté serveur, doublons ignorés).
 *  Format : date;compte;versement;solde (« Modèle » le télécharge). Un nom
 *  sans compte peut devenir un compte créé avant l'import. Importe dans le
 *  profil ouvert ; en vue foyer (ids préfixés, aucun profil visé) :
 *  « Choisir le profil ». */
export function CsvImportWizard() {
  // Defaults: tolerate partial contexts (tests, future shells).
  const {
    accounts = [], entries = [], accountHistory = {}, allPositions = [], currency = "EUR", profiles = [], currentProfile = "", reload,
  } = useAppData();
  const write = useWriteProfile();
  const money = useMoney();
  const [rows, setRows] = useState<CsvOperation[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  // Type des comptes à créer, par nom du fichier (deviné tant qu'on n'y touche pas).
  const [kinds, setKinds] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // Le solde du fichier est la valeur du compte : pour un compte à lignes, les
  // titres du jour en sont retirés (un relevé n'y porte que les espèces).
  const investAt = useMemo<InvestAt>(() => {
    const held = new Set(allPositions.map((p) => p.account_id));
    return (id, date) => {
      const account = held.has(id) ? accounts.find((a) => a.id === id) : undefined;
      return account ? investValueAt(account, entries, accountHistory[id], date) : 0;
    };
  }, [accounts, entries, accountHistory, allPositions]);
  const names = useMemo(() => [...new Set((rows ?? []).map((r) => r.account))], [rows]);
  const plan = useMemo(() => planImport(rows ?? [], mapping, entries, investAt), [rows, mapping, entries, investAt]);
  const count = (s: PlanStatus) => plan.lines.filter((l) => l.status === s).length;
  const profileName = profiles.find((p) => p.id === (write.profileId ?? currentProfile))?.name ?? currentProfile;

  const onFile = async (file: File | undefined) => {
    setError(null);
    setDone(null);
    if (!file) return;
    try {
      const parsed = parseOperationsCsv(await readFileText(file));
      setErrors(parsed.errors);
      if (parsed.rows.length === 0) {
        setRows(null);
        if (parsed.errors.length === 0) setError("Aucune opération trouvée dans ce fichier.");
        return;
      }
      setRows(parsed.rows);
      setMapping(suggestAccountMapping([...new Set(parsed.rows.map((r) => r.account))], accounts));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const reset = () => { setRows(null); setErrors([]); setMapping({}); setKinds({}); };
  const kindOf = (name: string) => kinds[name] ?? guessAccountKind(name);

  const downloadTemplate = () =>
    downloadText("scrat-modele.csv", csvTemplate(accounts, entries, todayLocalIso(), investAt), "text/csv");

  /** Crée les comptes « Nouveau compte » qui ont des lignes à importer ;
   *  renvoie leurs ids, par valeur de correspondance. */
  const createAccounts = async (): Promise<Record<string, string>> => {
    const ids: Record<string, string> = {};
    for (const name of names) {
      const key = mapping[name] ?? "";
      if (!isNewAccount(key) || !plan.entries.some((e) => e.accountId === key)) continue;
      const kind = kindOf(name);
      const created = await invoke<Account>("add_account", accountPayload(kind, name, openingValue(rows ?? [], name), ""));
      if (kind === "crypto") await invoke("set_account_asset_class", { accountId: created.id, assetClass: "crypto" });
      ids[key] = created.id;
    }
    return ids;
  };

  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      const ids = await createAccounts();
      const toImport = plan.entries.map((e) => (ids[e.accountId] ? { ...e, accountId: ids[e.accountId] } : e));
      const res = await invoke<{ added: number; skipped: number }>("import_entries", { entries: toImport });
      setDone(`${res.added} opération${res.added > 1 ? "s" : ""} ajoutée${res.added > 1 ? "s" : ""}`
        + (res.skipped > 0 ? `, ${res.skipped} doublon${res.skipped > 1 ? "s" : ""} ignoré${res.skipped > 1 ? "s" : ""}` : "") + ".");
      reset();
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const accountLabel = (id: string) =>
    isNewAccount(id) ? id.slice(NEW_ACCOUNT.length) : accounts.find((a) => a.id === id)?.label ?? "—";

  return (
    <div className="data-csv">
      <SettingRow
        label="Importer des opérations (CSV)"
        desc={
          rows === null && (
            <>
              Colonnes <code>date;compte;versement;solde</code>
              {write.reason !== "foyer" && <>, vers le profil « {profileName} »</>}
              {"\u00a0"}
              <InfoTip label="Format du CSV" text="En-tête facultatif, séparateur « ; » ou « , », décimales à virgule, dates JJ/MM/AAAA." />
            </>
          )
        }
      >
        {write.reason === "foyer" ? (
          <Button variant="secondary" onClick={() => write.chooseProfile()}>{write.chooseLabel}</Button>
        ) : (
          rows === null && (
            <>
              <Button variant="ghost" icon="download" onClick={downloadTemplate}>Modèle</Button>
              <label className="btn-secondary ui-btn set-file">
                Choisir un fichier…
                <input
                  type="file" accept=".csv,text/csv,text/plain" hidden disabled={!write.canWrite}
                  aria-label="Fichier CSV d'opérations"
                  onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }}
                />
              </label>
            </>
          )
        )}
      </SettingRow>

      {rows !== null && (
        <>
          <div className="data-mapping" role="group" aria-label="Correspondance des comptes">
            {names.map((name) => (
              <div key={name} className="data-map-row">
                <label>
                  <span>« {name} » →</span>
                  <select
                    className="ui-input" aria-label={`Compte pour « ${name} »`}
                    value={mapping[name] ?? ""}
                    onChange={(e) => setMapping((m) => ({ ...m, [name]: e.target.value }))}
                  >
                    <option value="">— Ignorer —</option>
                    <option value={NEW_ACCOUNT + name}>Nouveau compte</option>
                    {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                  </select>
                </label>
                {isNewAccount(mapping[name] ?? "") && (
                  <select
                    className="ui-input" aria-label={`Type du compte « ${name} »`}
                    value={kindOf(name)}
                    onChange={(e) => setKinds((k) => ({ ...k, [name]: e.target.value }))}
                  >
                    {ACCOUNT_KINDS.map((g) => (
                      <optgroup key={g.group} label={g.group}>
                        {g.items.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                      </optgroup>
                    ))}
                  </select>
                )}
              </div>
            ))}
          </div>

          <p className="data-summary">
            {count("ok")} à importer · {count("duplicate")} doublon{count("duplicate") > 1 ? "s" : ""} (même compte, date et solde)
            · {count("ignored")} ignorée{count("ignored") > 1 ? "s" : ""}{errors.length > 0 ? ` · ${errors.length} en erreur` : ""}
          </p>
          <div className="data-preview-wrap">
            <table className="data-preview">
              <thead>
                <tr><th>Date</th><th>Compte</th><th>Versement</th><th>Solde</th><th>Statut</th></tr>
              </thead>
              <tbody>
                {plan.lines.slice(0, PREVIEW_MAX).map((l) => (
                  <tr key={l.line} className={l.status === "ok" ? undefined : "data-skip"}>
                    <td>{l.date}</td>
                    <td>{l.accountId ? accountLabel(l.accountId) : l.account}</td>
                    <td className="num">{money(l.contribution, currency)}</td>
                    <td className="num">{money(l.balance, currency)}</td>
                    <td>{STATUS_LABEL[l.status]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {plan.lines.length > PREVIEW_MAX && <p className="set-note">… et {plan.lines.length - PREVIEW_MAX} autres lignes.</p>}
          <div className="set-actions data-csv-actions">
            <Button variant="primary" disabled={busy || !write.canWrite || plan.entries.length === 0} onClick={apply}>
              Importer {plan.entries.length} opération{plan.entries.length > 1 ? "s" : ""}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={reset}>Changer de fichier</Button>
          </div>
        </>
      )}

      {errors.length > 0 && (
        <ul className="data-errors" aria-label="Lignes en erreur">
          {errors.slice(0, 20).map((e) => <li key={e}>{e}</li>)}
          {errors.length > 20 && <li>… et {errors.length - 20} autres.</li>}
        </ul>
      )}
      {error && <p className="set-error" role="alert">{error}</p>}
      {done && <p className="set-ok" role="status">{done}</p>}
    </div>
  );
}
