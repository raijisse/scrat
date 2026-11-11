/**
 * Lit un montant saisi à la française comme à l'anglaise : « 12,50 »,
 * « 1 234,56 », « 1,234.56 », « −12,5 ». Renvoie NaN si ce n'est pas un nombre,
 * pour remplacer parseFloat sans changer les contrôles `Number.isFinite`.
 *
 * parseFloat("12,50") vaut 12 : le clavier décimal d'iOS en français n'a que
 * la virgule, donc chaque saisie au téléphone perdait ses centimes.
 */
export function parseAmount(raw: string): number {
  let s = raw
    .trim()
    .replace(/[\s   ']/g, "") // espaces (dont insécables) et apostrophes de milliers
    .replace(/[€$£]/g, "")
    .replace(/−/g, "-");
  if (s === "") return NaN;

  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    // Les deux sont présents : le dernier est la décimale, l'autre sépare les milliers.
    const thousands = lastComma > lastDot ? "." : ",";
    s = s.split(thousands).join("");
  } else if (lastComma >= 0 || lastDot >= 0) {
    // Un seul type de séparateur : une occurrence = décimale, plusieurs = milliers.
    const sep = lastComma >= 0 ? "," : ".";
    if (s.split(sep).length > 2) s = s.split(sep).join("");
  }
  s = s.replace(",", ".");

  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
  return Number(s);
}
