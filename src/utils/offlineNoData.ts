/** Décide d'afficher l'écran « Mac injoignable, aucune donnée en cache ».
 *
 *  Vrai uniquement quand, sur iOS, le Mac est injoignable ET on n'a JAMAIS
 *  réussi à charger de données (cache durable vide : 1re ouverture, ou
 *  désinstallation/reset). Dès qu'on a chargé une fois, on affiche le cache
 *  hors-ligne — jamais cet écran. On l'inhibe aussi pendant un chargement
 *  pour éviter qu'il clignote. PUR/TESTABLE. */
export function computeOfflineNoData(p: {
  isIOS: boolean;
  offline: boolean;
  everLoaded: boolean;
  loading: boolean;
}): boolean {
  return p.isIOS && p.offline && !p.everLoaded && !p.loading;
}
