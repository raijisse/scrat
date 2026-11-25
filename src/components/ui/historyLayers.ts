import { useEffect, useRef, useState } from "react";

/**
 * Couches d'historique. Une feuille ouverte (Sheet, BottomSheet) ou une étape
 * du point pose une entrée d'historique à la MÊME adresse, marquée dans
 * history.state par-dessus l'état du routeur (usr, key, idx gardés : le
 * routeur y lit la même page). Retour — bouton du navigateur, glissé de
 * Safari, geste deux doigts de l'app Mac, glissé maison de l'écran d'accueil —
 * dépile cette entrée : la couche du dessus se ferme, la page reste.
 *
 * - Fermeture normale (✕, voile, Échap, Enregistrer) : l'entrée est retirée
 *   par un retour, au tour suivant, si elle est encore l'entrée courante.
 * - Relais : une couche qui s'ouvre pendant qu'une autre se ferme
 *   (PositionSheet → OperationSheet) reprend son entrée.
 * - Navigation du routeur depuis une couche (une feuille qui mène ailleurs) :
 *   la page prend la place de l'entrée de la couche, un seul Retour ramène à
 *   la page d'avant.
 * - Une entrée sans couche ouverte (fermée sous une autre, ou d'avant un
 *   rechargement) est sautée quand Retour y mène.
 */

const KEY = "scratLayer";
// Distingue les entrées de ce chargement de celles d'avant un rechargement.
const RUN = Math.random().toString(36).slice(2, 10);
/** Un retour lancé ici sans popstate au-delà de ce délai est tenu pour fait. */
const TRAVEL_TIMEOUT_MS = 1000;

interface Mark {
  run: string;
  id: number;
  /** Rang au-dessus de l'entrée de la page (1 : la première couche). */
  depth: number;
}

interface Entry {
  id: number;
  depth: number;
  /** Son entrée d'historique est posée (et toujours là). */
  placed: boolean;
  onPop: () => void;
}

export interface HistoryLayer {
  readonly id: number;
  /** Fermeture normale : retire l'entrée sans naviguer ailleurs. */
  close(): void;
}

type StateFn = (data: unknown, unused: string, url?: string | URL | null) => void;

let seq = 0;
let stack: Entry[] = [];
let closing: Entry[] = [];
let closeTimer: ReturnType<typeof setTimeout> | null = null;
let travelling = 0;
let travelTimer: ReturnType<typeof setTimeout> | null = null;
let waiting: (() => void)[] = [];
let nativePush: StateFn | null = null;
let nativeReplace: StateFn | null = null;

function markOf(state: unknown): Mark | null {
  const m = state && typeof state === "object" ? (state as Record<string, unknown>)[KEY] : null;
  return m && typeof m === "object" && typeof (m as Mark).id === "number" ? (m as Mark) : null;
}
const here = () => markOf(window.history.state);
const ours = (m: Mark | null): m is Mark => m?.run === RUN;

function withMark(state: unknown, mark: Mark): Record<string, unknown> {
  return { ...(state && typeof state === "object" ? (state as Record<string, unknown>) : {}), [KEY]: mark };
}

/** Même page (le fragment compte : routes du mode démo). */
function samePage(url?: string | URL | null): boolean {
  if (url == null) return true;
  const u = new URL(String(url), window.location.href);
  const page = (l: { pathname: string; hash: string }) => l.pathname + l.hash.replace(/\?.*$/, "");
  return page(u) === page(window.location);
}

/** L'entrée de la couche `m` est remplacée par une page : plus rien à retirer pour elle. */
function detach(m: Mark) {
  if (!ours(m)) return;
  for (const e of stack) if (e.id === m.id) e.placed = false;
  closing = closing.filter((e) => e.id !== m.id);
}

function install() {
  if (nativePush) return;
  const h = window.history;
  const push: StateFn = h.pushState.bind(h);
  const replace: StateFn = h.replaceState.bind(h);
  nativePush = push;
  nativeReplace = replace;
  h.pushState = (data, unused, url) => {
    const m = here();
    if (!m) return push(data, unused, url);
    // Le routeur quitte une couche : la page prend la place de son entrée.
    detach(m);
    replace(data, unused, url);
  };
  h.replaceState = (data, unused, url) => {
    const m = here();
    if (m && !markOf(data)) {
      // Même page (un filtre, un onglet) : l'entrée reste celle de la couche.
      if (samePage(url)) return replace(withMark(data, m), unused, url);
      detach(m);
    }
    replace(data, unused, url);
  };
  window.addEventListener("popstate", onPopState);
}

function travel(delta: number) {
  travelling++;
  if (travelTimer) clearTimeout(travelTimer);
  travelTimer = setTimeout(() => {
    travelling = 0;
    flushWaiting();
  }, TRAVEL_TIMEOUT_MS);
  window.history.go(delta);
}

function flushWaiting() {
  if (travelling > 0) return;
  if (travelTimer) {
    clearTimeout(travelTimer);
    travelTimer = null;
  }
  const w = waiting;
  waiting = [];
  for (const f of w) f();
}

function onPopState() {
  if (travelling > 0) travelling--;
  const m = here();
  // Lu avant les fermetures : une couche fermée peut faire quitter la page (le point).
  const orphan = !!m && !(ours(m) && stack.some((e) => e.placed && e.id === m.id));
  // Les couches au-dessus de l'entrée atteinte se ferment, celle du dessus d'abord.
  const above = stack.filter((e) => e.placed && (!ours(m) || e.id > m.id));
  stack = stack.filter((e) => !above.includes(e));
  for (const e of above.reverse()) {
    e.placed = false;
    e.onPop();
  }
  if (orphan) {
    travel(-1);
    return;
  }
  flushWaiting();
}

function place(e: Entry) {
  if (!stack.includes(e) || e.placed) return;
  const m = here();
  const state = window.history.state;
  const leaving = ours(m) ? closing.find((c) => c.id === m.id) : undefined;
  if (leaving) {
    closing = closing.filter((c) => c !== leaving);
    e.depth = leaving.depth;
    nativeReplace!(withMark(state, { run: RUN, id: e.id, depth: e.depth }), "");
  } else {
    e.depth = (m?.depth ?? 0) + 1;
    nativePush!(withMark(state, { run: RUN, id: e.id, depth: e.depth }), "");
  }
  e.placed = true;
}

function flushClosing() {
  closeTimer = null;
  const gone = closing;
  closing = [];
  const m = here();
  if (!ours(m) || !gone.some((e) => e.id === m.id)) return;
  // L'entrée courante et celles juste dessous qui se ferment avec elle : un seul retour.
  let n = 1;
  while (gone.some((e) => e.depth === m.depth - n)) n++;
  travel(-n);
}

function release(e: Entry) {
  const i = stack.indexOf(e);
  if (i < 0) return; // déjà dépilée par Retour
  stack.splice(i, 1);
  if (!e.placed) return;
  e.placed = false;
  closing.push(e);
  // Au tour suivant : une couche qui s'ouvre d'ici là reprend l'entrée.
  closeTimer ??= setTimeout(flushClosing, 0);
}

/** Pose une couche. `onPop` : Retour l'a dépilée (son entrée n'est plus là). */
export function openLayer(onPop: () => void): HistoryLayer {
  if (typeof window === "undefined") return { id: 0, close() {} };
  install();
  const e: Entry = { id: ++seq, depth: 0, placed: false, onPop };
  stack.push(e);
  if (travelling > 0) waiting.push(() => place(e));
  else place(e);
  return { id: e.id, close: () => release(e) };
}

/** Plus aucun retour lancé ici n'est en cours. */
export function historySettled(): Promise<void> {
  return new Promise((resolve) => {
    if (travelling > 0) waiting.push(resolve);
    else resolve();
  });
}

/**
 * Quitter la page : oublie toutes les couches, sans les fermer une à une, et
 * retire leurs entrées d'un seul retour jusqu'à l'entrée de la page.
 */
export async function unwindLayers(): Promise<void> {
  if (typeof window === "undefined" || !nativePush) return;
  for (const e of stack) e.placed = false;
  stack = [];
  closing = [];
  if (closeTimer) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }
  await historySettled();
  const depth = here()?.depth ?? 0;
  if (depth > 0) {
    travel(-depth);
    await historySettled();
  }
}

/**
 * Une couche tant que `active` : Retour appelle `onPop` (la fermer). Si le
 * parent la garde ouverte (une confirmation, un refus), son entrée est reposée
 * pour que le Retour suivant la trouve encore.
 */
export function useHistoryLayer(active: boolean, onPop: () => void): void {
  const onPopRef = useRef(onPop);
  onPopRef.current = onPop;
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    if (!active) return;
    const layer = openLayer(() => {
      onPopRef.current();
      setGeneration((g) => g + 1);
    });
    return () => layer.close();
  }, [active, generation]);
}
