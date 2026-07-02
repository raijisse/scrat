import { useEffect, useRef } from "react";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { useAppData } from "../AppDataContext";
import { isTauri, isIOS } from "../platform";
import { computeReviewState, formatAgo, daysSinceDate } from "./accountRecency";
import type { Account, Entry, Position } from "../types";

export const REMINDER_THROTTLE_DAYS = 7;
const NOTIFIED_KEY = "scrat-review-notified";

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Rappel envoyé il y a moins de REMINDER_THROTTLE_DAYS jours ? */
export function isReminderThrottled(now: Date): boolean {
  const stored = localStorage.getItem(NOTIFIED_KEY);
  return stored != null && daysSinceDate(stored, now) < REMINDER_THROTTLE_DAYS;
}

export function recordReminderSent(now: Date): void {
  localStorage.setItem(NOTIFIED_KEY, isoDate(now));
}

interface ReminderData {
  accounts: Account[];
  entries: Entry[];
  allPositions: Position[];
}

/** Décision + effet : poste une notif macOS si stale, non throttlé, desktop, permission OK.
 *  `isDesktop` est injecté (calculé par le hook) pour rester testable sans mocker platform. */
export async function maybeNotify(data: ReminderData, now: Date, isDesktop: boolean): Promise<void> {
  if (!isDesktop) return;
  const { staleForNudge, lastReviewDaysSince } = computeReviewState(data.accounts, data.entries, data.allPositions, now);
  if (!staleForNudge || lastReviewDaysSince == null) return;
  if (isReminderThrottled(now)) return;
  let granted = await isPermissionGranted();
  if (!granted) granted = (await requestPermission()) === "granted";
  if (!granted) return;
  sendNotification({ title: "Scrat", body: `Tu n'as pas fait le point depuis ${formatAgo(lastReviewDaysSince)}.` });
  recordReminderSent(now);
}

/** Monté une fois (AppShell). Vérifie la staleness au montage puis chaque heure ;
 *  no-op hors app Mac (isTauri && !isIOS). */
export function useReviewReminder(): void {
  const { accounts, entries, allPositions } = useAppData();
  const dataRef = useRef<ReminderData>({ accounts, entries, allPositions });
  dataRef.current = { accounts, entries, allPositions };

  useEffect(() => {
    const isDesktop = isTauri && !isIOS;
    const check = () => { maybeNotify(dataRef.current, new Date(), isDesktop).catch(() => {}); };
    check();
    const id = setInterval(check, 3_600_000); // horaire
    return () => clearInterval(id);
  }, []);
}
