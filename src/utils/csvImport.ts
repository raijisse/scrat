import type { Account, Entry } from "../types";
import { deaccent } from "./profileId";

/** Format attendu (en-tête facultatif, colonnes dans n'importe quel ordre si
 *  l'en-tête est présent) : `date;compte;versement;solde`. Séparateur `;`,
 *  `,` ou tabulation ; décimales à virgule ou à point ; dates JJ/MM/AAAA ou
 *  AAAA-MM-JJ. Un versement vide vaut 0 ; le solde est obligatoire. */
export interface CsvOperation {
  /** Numéro de ligne dans le fichier (1 = première ligne). */
  line: number;
  /** ISO AAAA-MM-JJ. */
  date: string;
  /** Nom du compte tel qu'écrit dans le fichier. */
  account: string;
  contribution: number;
  balance: number;
}

export interface CsvParseResult {
  rows: CsvOperation[];
  errors: string[];
}

type Column = "date" | "account" | "contribution" | "balance";

const HEADER_ALIASES: Record<Column, string[]> = {
  date: ["date", "jour"],
  account: ["compte", "account", "libelle compte", "nom du compte"],
  contribution: ["versement", "versements", "apport", "contribution", "depot"],
  balance: ["solde", "balance", "valeur", "montant total"],
};

const norm = (s: string) => deaccent(s).toLowerCase().trim().replace(/\s+/g, " ");

/** "1 234,56 €" → 1234.56 ; "" → null ; texte illisible → NaN. */
export function parseAmount(raw: string): number | null {
  let s = raw.replace(/[\s  €]/g, "").replace(/^\+/, "");
  if (s === "") return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    // Le dernier des deux est le séparateur décimal, l'autre groupe les milliers.
    const decimal = lastComma > lastDot ? "," : ".";
    const thousands = decimal === "," ? "." : ",";
    s = s.split(thousands).join("").replace(decimal, ".");
  } else if (lastComma >= 0) {
    s = s.replace(",", ".");
  }
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}

/** JJ/MM/AAAA, J/M/AAAA, JJ-MM-AAAA, JJ.MM.AAAA, JJ/MM/AA ou AAAA-MM-JJ → ISO ;
 *  null si illisible ou impossible (31/02). */
export function parseDate(raw: string): string | null {
  const s = raw.trim();
  let y: number, m: number, d: number;
  let match = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if ((match = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/))) {
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (y < 100) y += 2000;
  } else {
    return null;
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Découpe une ligne CSV (guillemets doubles, "" échappé). */
function splitLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') {
      quoted = true;
    } else if (c === sep) {
      out.push(cur); cur = "";
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out.map((f) => f.trim());
}

/** Séparateur le plus fréquent hors guillemets sur la première ligne. */
function detectSeparator(firstLine: string): string {
  const unquoted = firstLine.replace(/"[^"]*"/g, "");
  const counts = [";", "\t", ","].map((sep) => [sep, unquoted.split(sep).length - 1] as const);
  const best = counts.reduce((a, b) => (b[1] > a[1] ? b : a));
  return best[1] > 0 ? best[0] : ";";
}

function headerColumns(fields: string[]): Partial<Record<Column, number>> | null {
  const found: Partial<Record<Column, number>> = {};
  fields.forEach((f, i) => {
    const n = norm(f);
    for (const col of Object.keys(HEADER_ALIASES) as Column[]) {
      if (found[col] === undefined && HEADER_ALIASES[col].includes(n)) found[col] = i;
    }
  });
  return Object.keys(found).length > 0 ? found : null;
}

export function parseOperationsCsv(text: string): CsvParseResult {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const firstIdx = lines.findIndex((l) => l.trim() !== "");
  if (firstIdx < 0) return { rows: [], errors: ["Le fichier est vide."] };

  const sep = detectSeparator(lines[firstIdx]);
  const header = headerColumns(splitLine(lines[firstIdx], sep));
  const cols: Partial<Record<Column, number>> = header ?? { date: 0, account: 1, contribution: 2, balance: 3 };
  const missing = (["date", "account", "balance"] as Column[]).filter((c) => cols[c] === undefined);
  if (missing.length > 0) {
    const fr: Record<Column, string> = { date: "date", account: "compte", contribution: "versement", balance: "solde" };
    return { rows: [], errors: [`Colonnes manquantes dans l'en-tête : ${missing.map((c) => fr[c]).join(", ")}.`] };
  }

  const rows: CsvOperation[] = [];
  const errors: string[] = [];
  for (let i = header ? firstIdx + 1 : firstIdx; i < lines.length; i++) {
    if (lines[i].trim() === "") continue;
    const f = splitLine(lines[i], sep);
    const n = i + 1;
    const get = (c: Column) => (cols[c] === undefined ? "" : f[cols[c]!] ?? "");
    const date = parseDate(get("date"));
    if (!date) { errors.push(`Ligne ${n} : date illisible « ${get("date")} » (JJ/MM/AAAA ou AAAA-MM-JJ).`); continue; }
    const account = get("account");
    if (!account) { errors.push(`Ligne ${n} : nom de compte manquant.`); continue; }
    const balance = parseAmount(get("balance"));
    if (balance === null || Number.isNaN(balance)) { errors.push(`Ligne ${n} : solde manquant ou illisible.`); continue; }
    const contribution = parseAmount(get("contribution"));
    if (contribution !== null && Number.isNaN(contribution)) { errors.push(`Ligne ${n} : versement illisible « ${get("contribution")} ».`); continue; }
    rows.push({ line: n, date, account, contribution: contribution ?? 0, balance });
  }
  return { rows, errors };
}

/** Propose, pour chaque nom de compte du fichier, le compte existant de même
 *  libellé (accents et casse ignorés) ; "" = à choisir ou ignorer. */
export function suggestAccountMapping(names: string[], accounts: Pick<Account, "id" | "label">[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of names) {
    out[name] = accounts.find((a) => norm(a.label) === norm(name))?.id ?? "";
  }
  return out;
}

export type PlanStatus = "ok" | "duplicate" | "ignored";

export interface ImportPlan {
  lines: (CsvOperation & { accountId: string; status: PlanStatus })[];
  /** Ce qui sera envoyé au serveur (statut ok uniquement). */
  entries: { accountId: string; date: string; contribution: number; balance: number }[];
}

/** Même clé que le serveur (storage::entry_key) : compte, date, solde au centime. */
const dupKey = (accountId: string, date: string, balance: number) => `${accountId}|${date}|${Math.round(balance * 100)}`;

/** Applique la correspondance des comptes et marque les doublons (déjà saisis,
 *  ou répétés dans le fichier) et les lignes de comptes ignorés. */
export function planImport(
  rows: CsvOperation[],
  mapping: Record<string, string>,
  existing: Pick<Entry, "account_id" | "date" | "balance">[],
): ImportPlan {
  const seen = new Set(existing.map((e) => dupKey(e.account_id, e.date, e.balance)));
  const lines: ImportPlan["lines"] = [];
  const entries: ImportPlan["entries"] = [];
  for (const r of rows) {
    const accountId = mapping[r.account] ?? "";
    let status: PlanStatus = "ok";
    if (!accountId) status = "ignored";
    else if (seen.has(dupKey(accountId, r.date, r.balance))) status = "duplicate";
    else seen.add(dupKey(accountId, r.date, r.balance));
    lines.push({ ...r, accountId, status });
    if (status === "ok") entries.push({ accountId, date: r.date, contribution: r.contribution, balance: r.balance });
  }
  return { lines, entries };
}
