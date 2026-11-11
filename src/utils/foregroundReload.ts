/** Au-delà de ce délai, revenir sur l'onglet recharge les données. */
export const FOREGROUND_STALE_MS = 2 * 60_000;

/**
 * Faut-il recharger quand l'app revient au premier plan ?
 *  - app Mac (Tauri desktop) : jamais, les données sont locales ;
 *  - app iOS : toujours, c'est ce qui la sort de l'état « collé hors ligne » ;
 *  - web (Safari, PWA) : si le dernier chargement date de plus de 2 min — une
 *    saisie faite sur le Mac apparaît au retour sur l'onglet (ux-m17), sans
 *    recharger à chaque aller-retour d'onglet.
 */
export function shouldReloadOnForeground(p: {
  isTauri: boolean;
  isIOS: boolean;
  lastLoadedAt: number | null;
  now: number;
}): boolean {
  if (p.isTauri && !p.isIOS) return false;
  if (p.isIOS) return true;
  return p.lastLoadedAt === null || p.now - p.lastLoadedAt > FOREGROUND_STALE_MS;
}
