/** Facteur d'annuité : part de capital empruntée remboursée chaque mois. r = taux ÷ 12, 1/n si taux nul. */
export function annuityFactor(annualRate: number, months: number): number {
  const r = annualRate / 12;
  if (r === 0) return 1 / months;
  return r / (1 - Math.pow(1 + r, -months));
}

/** Capital empruntable pour une mensualité donnée (taux annuel en fraction, durée en mois). */
export function principalFor(payment: number, annualRate: number, months: number): number {
  return payment / annuityFactor(annualRate, months);
}

/** Mensualité pour un capital emprunté donné (taux annuel en fraction, durée en mois). */
export function paymentFor(principal: number, annualRate: number, months: number): number {
  return principal * annuityFactor(annualRate, months);
}
