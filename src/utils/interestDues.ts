import type { Account, Entry, OperationRecord } from "../types";
import { isRated, yearInterest } from "./livrets";
import { statementDays } from "./operations";

/**
 * Intérêts de fin d'année à confirmer (S2). Les livrets réglementés (Livret
 * A, LDDS, LEP) versent leurs intérêts le 31 décembre ; dès le 1er janvier,
 * ceux de l'année passée, estimés à la quinzaine (livrets.ts), se proposent
 * dans « À confirmer ». Confirmer écrit une opération Intérêts au 31/12 ; le
 * montant se corrige avec le chiffre de la banque. Rien n'est proposé quand
 * le compte les contient déjà : un relevé après le 31/12, ou des intérêts
 * saisis depuis le 1er décembre.
 */

export interface InterestDue {
  /** Clé stable : « interets:<compte>:<année> ». */
  key: string;
  accountId: string;
  year: number;
  /** Le 31/12 de l'année : jour de l'opération. */
  date: string;
  /** Estimation à la quinzaine, au centime. */
  amount: number;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/** En deçà, rien à confirmer (un livret vide ou ouvert le 31/12). */
const MIN_INTEREST = 0.5;

export function interestDues(
  d: { accounts: Pick<Account, "id" | "initial_balance" | "opening_date" | "envelope_type">[]; entries: Entry[]; operations?: Pick<OperationRecord, "id" | "kind" | "date" | "account_id">[] },
  /** Jour J (AAAA-MM-JJ), injectable pour les tests. */
  today: string,
): InterestDue[] {
  const year = +today.slice(0, 4) - 1;
  const date = `${year}-12-31`;
  const operations = d.operations ?? [];
  const out: InterestDue[] = [];
  for (const a of d.accounts) {
    if (!isRated(a.envelope_type)) continue;
    // Un relevé après le 31/12 contient déjà les intérêts.
    if (statementDays(a.id, d.entries, operations).some((day) => day > date)) continue;
    // Des intérêts déjà saisis (le 31/12, ou à leur arrivée sur le compte).
    if (operations.some((o) => o.kind === "interest" && o.account_id === a.id && o.date >= `${year}-12-01`)) continue;
    const amount = round2(yearInterest(a, d.entries, year) ?? 0);
    if (!(amount >= MIN_INTEREST)) continue;
    out.push({ key: `interets:${a.id}:${year}`, accountId: a.id, year, date, amount });
  }
  return out;
}
