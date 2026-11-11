const pad2 = (n: number) => String(n).padStart(2, "0");

/** « AAAA-MM-JJ » d'une date lue dans le fuseau de l'appareil. */
export function localIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * La date du jour pour un champ de formulaire, au sens de l'utilisateur.
 * toISOString() la calcule en UTC : à Paris, une saisie faite entre 0 h et
 * 1-2 h tombait sur la veille, et au 1er janvier sur l'année précédente.
 */
export function todayLocalIso(): string {
  return localIsoDate(new Date());
}
