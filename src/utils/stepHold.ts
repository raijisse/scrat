import type { DailyPoint } from "../types";

/** Somme de plusieurs séries journalières en step-hold : union triée des dates ;
 *  à chaque date, somme de la dernière valeur connue (≤ date) de chaque série,
 *  0 avant son premier point. Merge de curseurs, O(n). */
export function sumStepHold(series: DailyPoint[][]): DailyPoint[] {
  const sorted = series.map((s) => [...s].sort((a, b) => a.date.localeCompare(b.date)));
  const cursors = sorted.map(() => 0);
  const last = sorted.map(() => 0);
  const out: DailyPoint[] = [];
  for (;;) {
    let next: string | null = null;
    sorted.forEach((s, i) => {
      const p = s[cursors[i]];
      if (p && (next === null || p.date < next)) next = p.date;
    });
    if (next === null) break;
    sorted.forEach((s, i) => {
      // plusieurs points à la même date : le dernier l'emporte
      while (cursors[i] < s.length && s[cursors[i]].date === next) {
        last[i] = s[cursors[i]].total;
        cursors[i]++;
      }
    });
    out.push({ date: next, total: last.reduce((a, b) => a + b, 0) });
  }
  return out;
}
