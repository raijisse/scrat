import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { invoke } from "../invoke-adapter";
import { useAppData } from "../AppDataContext";
import { useScope } from "../ScopeContext";
import { useWritesLocked } from "./offline";
import { useIsReader } from "./access";
import { endedSeenKeys, type Insight } from "./alerts";
import { todayLocalIso } from "./dates";

/**
 * « Vu » des alertes de situation (plafond atteint, échéance…) : une alerte
 * ouverte quitte l'accueil de la personne qui l'a ouverte, sur tous ses
 * appareils (liste tenue par le serveur, sur son profil). Les autres la
 * gardent. « Tout voir » (Fiscalité) liste toujours tout.
 *
 * La personne est celle de l'appareil, pas le profil affiché : regarder le
 * profil d'Eva depuis le téléphone de Régis ne lève rien pour Eva.
 */

const OWNER_KEY = "scrat:deviceOwner";
const ownerListeners = new Set<() => void>();

function readOwner(): string {
  try {
    return localStorage.getItem(OWNER_KEY) ?? "";
  } catch {
    return "";
  }
}

export function writeDeviceOwner(id: string): void {
  try {
    localStorage.setItem(OWNER_KEY, id);
  } catch {
    /* stockage bloqué : l'appareil reprendra le profil ouvert */
  }
  ownerListeners.forEach((cb) => cb());
}

function subscribeOwner(cb: () => void): () => void {
  ownerListeners.add(cb);
  return () => {
    ownerListeners.delete(cb);
  };
}

/**
 * À qui est cet appareil : retenu une fois (le profil ouvert la première
 * fois), modifiable dans Réglages › Profils. Un profil supprimé depuis se
 * remplace par le profil ouvert.
 */
export function useDeviceOwner(): { owner: string; setOwner: (id: string) => void } {
  const { profiles = [], profilesLoaded, currentProfile = "" } = useAppData();
  const stored = useSyncExternalStore(subscribeOwner, readOwner, () => "");
  const known = profiles.some((p) => p.id === stored);
  const fallback = profiles.some((p) => p.id === currentProfile) ? currentProfile : "";
  const owner = known ? stored : fallback;
  useEffect(() => {
    if (profilesLoaded && !known && fallback) writeDeviceOwner(fallback);
  }, [profilesLoaded, known, fallback]);
  return { owner, setOwner: writeDeviceOwner };
}

// --- liste des « vu », par personne, partagée entre les pages -----------------

type SeenMap = Record<string, string>;
const lists = new Map<string, SeenMap>();
const inflight = new Map<string, Promise<void>>();
const seenListeners = new Set<() => void>();
let stamp = 0;

function notify(): void {
  stamp++;
  seenListeners.forEach((cb) => cb());
}

function subscribeSeen(cb: () => void): () => void {
  seenListeners.add(cb);
  return () => {
    seenListeners.delete(cb);
  };
}

function fetchSeen(owner: string): Promise<void> {
  const running = inflight.get(owner);
  if (running) return running;
  const p = invoke<{ seen: SeenMap }>("get_seen_insights", { profileId: owner })
    .then((res) => {
      lists.set(owner, { ...(res?.seen ?? {}) });
      notify();
    })
    // Illisible (hors ligne, ancien serveur) : rien de masqué, l'accueil reste complet.
    .catch(() => {})
    .finally(() => inflight.delete(owner));
  inflight.set(owner, p);
  return p;
}

function write(owner: string, add: string[], remove: string[]): void {
  const next = { ...(lists.get(owner) ?? {}) };
  for (const k of remove) delete next[k];
  for (const k of add) next[k] ??= todayLocalIso();
  lists.set(owner, next);
  notify();
  invoke<{ seen: SeenMap }>("mark_insights_seen", { profileId: owner, add, remove })
    .then((res) => {
      if (res?.seen) {
        lists.set(owner, { ...res.seen });
        notify();
      }
    })
    // Échec : le « vu » reste sur cet écran ; la prochaine lecture dira le vrai.
    .catch(() => {});
}

/** Pour les tests : oublie les listes en mémoire. */
export function resetSeenInsights(): void {
  lists.clear();
  inflight.clear();
  notify();
}

export interface SeenInsights {
  /** Clés vues par la personne de l'appareil (vide tant que la liste n'est pas lue). */
  seen: ReadonlySet<string>;
  /** Liste lue au moins une fois : seulement alors on peut oublier une clé. */
  ready: boolean;
  /** Marque une alerte ouverte ; sans effet sans clé, hors ligne ou en lecture seule. */
  markSeen: (insight: Insight) => void;
  /** Oublie des clés dont la situation a pris fin. */
  forget: (keys: string[]) => void;
}

export function useSeenInsights(): SeenInsights {
  const { owner } = useDeviceOwner();
  const locked = useWritesLocked();
  const reader = useIsReader();
  useSyncExternalStore(subscribeSeen, () => stamp, () => 0);
  const list = owner ? lists.get(owner) : undefined;

  // Relue à chaque arrivée sur la page et au retour sur l'app : un « vu »
  // posé sur un autre appareil s'applique ici.
  useEffect(() => {
    if (!owner || reader) return;
    void fetchSeen(owner);
    const onVisible = () => {
      if (document.visibilityState === "visible") void fetchSeen(owner);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [owner, reader]);

  const seen = useMemo(() => new Set(Object.keys(list ?? {})), [list]);
  const markSeen = useCallback(
    (i: Insight) => {
      const keys = [i.seenKey, ...(i.seenKeys ?? [])].filter((k): k is string => !!k && !seen.has(k));
      if (keys.length === 0 || !owner || locked) return;
      write(owner, keys, []);
    },
    [owner, locked, seen],
  );
  const forget = useCallback(
    (keys: string[]) => {
      if (!owner || locked || keys.length === 0) return;
      write(owner, [], keys);
    },
    [owner, locked],
  );
  return { seen, ready: !!list, markSeen, forget };
}

/**
 * Oublie les « vu » dont la situation a pris fin, une fois les données du
 * périmètre chargées en entier (jamais pendant un changement de profil ni
 * sur un foyer incomplet : l'alerte manquerait sans que la situation ait
 * changé). `all` = buildInsights sans limite.
 */
export function useForgetEndedInsights(all: Insight[], { seen, ready, forget }: SeenInsights): void {
  const { loading, everLoaded, loadedProfile, currentProfile, foyerMissing = [], foyerError } = useAppData();
  const { isFoyer, members } = useScope();
  const settled = everLoaded && !loading && !foyerError && (isFoyer ? foyerMissing.length === 0 : loadedProfile === currentProfile);
  const loaded = isFoyer ? members.map((m) => m.id) : currentProfile ? [currentProfile] : [];
  const ended = settled && ready ? endedSeenKeys(seen, all, loaded) : [];
  const key = ended.length > 0 ? JSON.stringify(ended) : "";
  useEffect(() => {
    if (key) forget(JSON.parse(key) as string[]);
  }, [key, forget]);
}
