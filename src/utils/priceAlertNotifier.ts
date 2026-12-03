import { useEffect, useRef } from "react";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { useAppData } from "../AppDataContext";
import { isIOS, isTauri } from "../platform";

/**
 * Alertes de prix atteintes : une notification sur le Mac quand l'app est
 * ouverte, une seule fois par alerte et par jour. Rien sur iPhone ni dans un
 * navigateur. Les cours se relisent toutes les 15 minutes (le serveur les tient
 * à jour chaque minute).
 */

const NOTIFIED_KEY = "scrat.priceAlertNotified";
export const REFRESH_MS = 15 * 60_000;

export interface AlertHit {
  /** La clé de « vu » de l'alerte : une notification par clé et par jour. */
  key: string;
  title: string;
  body: string;
}

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function readSent(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(NOTIFIED_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

/** Notifie les alertes atteintes pas encore notifiées aujourd'hui (app Mac seulement). */
export async function notifyHits(hits: AlertHit[], now: Date, isDesktop: boolean): Promise<void> {
  if (!isDesktop || hits.length === 0) return;
  const sent = readSent();
  const today = day(now);
  const fresh = hits.filter((h) => sent[h.key] !== today);
  if (fresh.length === 0) return;
  let granted = await isPermissionGranted();
  if (!granted) granted = (await requestPermission()) === "granted";
  if (!granted) return;
  for (const h of fresh) {
    sendNotification({ title: h.title, body: h.body });
    sent[h.key] = today;
  }
  try {
    localStorage.setItem(NOTIFIED_KEY, JSON.stringify(sent));
  } catch {
    /* stockage bloqué : la notification pourra revenir */
  }
}

/** Monté une fois (AppShell) : relit les cours toutes les 15 minutes et notifie les seuils atteints. */
export function usePriceAlertNotifier(hits: AlertHit[]): void {
  const { reload } = useAppData();
  const isDesktop = isTauri && !isIOS;
  const key = hits.map((h) => h.key).join("|");
  const hitsRef = useRef(hits);
  hitsRef.current = hits;
  useEffect(() => {
    notifyHits(hitsRef.current, new Date(), isDesktop).catch(() => {});
  }, [key, isDesktop]);
  useEffect(() => {
    if (!isDesktop) return;
    const id = setInterval(() => void reload().catch(() => {}), REFRESH_MS);
    return () => clearInterval(id);
  }, [isDesktop, reload]);
}
