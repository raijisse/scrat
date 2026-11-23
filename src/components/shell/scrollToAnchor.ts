/**
 * Défilement vers une carte (#sortie, #donnees…) après un changement de page.
 * La carte peut ne pas exister encore (données en chargement) : on l'attend.
 * Une fois trouvée, on la suit un court moment, le temps que le contenu
 * au-dessus finisse de se rendre. Le moindre geste de l'utilisateur arrête
 * tout : on ne le ramène jamais de force.
 */

/** Attente maximale de la carte (premier chargement au téléphone). */
const WAIT_MS = 10_000;
/** Suivi après l'apparition (graphiques, cartes chargées après coup). */
const SETTLE_MS = 1_500;
/** Air entre le haut de l'écran (ou l'en-tête collant) et la carte. */
const GAP = 16;

const USER_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** Bas de l'en-tête collant du téléphone, 0 sans lui. */
function stickyOffset(): number {
  const bar = document.querySelector<HTMLElement>(".topbar");
  return bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
}

/** Lance le défilement ; la fonction rendue l'annule. */
export function scrollToAnchor(id: string): () => void {
  const start = Date.now();
  let foundAt: number | null = null;
  let frame = 0;
  let done = false;

  const stop = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(frame);
    for (const e of USER_EVENTS) window.removeEventListener(e, stop);
  };
  for (const e of USER_EVENTS) window.addEventListener(e, stop, { passive: true });

  const step = () => {
    if (done) return;
    const now = Date.now();
    const el = document.getElementById(id);
    if (!el) {
      if (now - start > WAIT_MS) return stop();
      frame = requestAnimationFrame(step);
      return;
    }
    foundAt ??= now;
    const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const target = Math.round(Math.min(max, Math.max(0, el.getBoundingClientRect().top + window.scrollY - stickyOffset() - GAP)));
    if (Math.abs(window.scrollY - target) > 1) window.scrollTo(0, target);
    if (now - foundAt > SETTLE_MS) return stop();
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return stop;
}
