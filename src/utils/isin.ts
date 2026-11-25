/**
 * ISIN côté client : reconnaître qu'une recherche de ligne EST un ISIN, pour
 * proposer une ligne sans cotation (une UC d'assurance-vie absente de Yahoo),
 * valorisée par les cours saisis au point. Même règle que
 * src-tauri/src/isin.rs (valid_isin) : 2 lettres, 9 caractères, 1 chiffre, et
 * la clé de contrôle (Luhn sur les chiffres, lettres converties A=10 … Z=35).
 */

/** « fr0010148981 », « FR 0010 1489 81 » → « FR0010148981 » s'il est valide, sinon null. */
export function asIsin(raw: string): string | null {
  const s = raw.replace(/\s+/g, "").toUpperCase();
  return validIsin(s) ? s : null;
}

export function validIsin(s: string): boolean {
  if (!/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(s)) return false;
  const digits: number[] = [];
  for (const c of s) {
    const v = parseInt(c, 36);
    if (v >= 10) digits.push(Math.floor(v / 10), v % 10);
    else digits.push(v);
  }
  let sum = 0;
  digits.reverse().forEach((d, i) => {
    if (i % 2 === 1) {
      const x = d * 2;
      sum += x > 9 ? x - 9 : x;
    } else sum += d;
  });
  return sum % 10 === 0;
}
