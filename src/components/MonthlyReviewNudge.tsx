import { useState, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { useReadOnly } from "../utils/offline";
import { computeReviewState, formatAgo } from "../utils/accountRecency";
import "./MonthlyReviewNudge.css";

const SNOOZE_KEY = "scrat-review-snooze";

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Snoozé si « Plus tard » a été cliqué aujourd'hui (réapparaît le lendemain). */
export function isReviewSnoozed(now: Date): boolean {
  return localStorage.getItem(SNOOZE_KEY) === isoDate(now);
}

export function snoozeReview(now: Date): void {
  localStorage.setItem(SNOOZE_KEY, isoDate(now));
}

export function MonthlyReviewNudge() {
  const { accounts, entries, allPositions } = useAppData();
  const navigate = useNavigate();
  const readOnly = useReadOnly();
  const now = useMemo(() => new Date(), []); // figé au montage : cohérent entre l'init du snooze et le handler
  const { staleForNudge, lastReviewDaysSince } = computeReviewState(accounts, entries, allPositions, now);
  const [snoozed, setSnoozed] = useState(() => isReviewSnoozed(now));

  if (readOnly || snoozed || !staleForNudge || lastReviewDaysSince == null) return null;

  return (
    <div className="review-nudge" role="status">
      <span className="review-nudge-text">
        Tu n'as pas fait le point depuis {formatAgo(lastReviewDaysSince)}.
      </span>
      <div className="review-nudge-actions">
        <button type="button" className="review-nudge-cta" onClick={() => navigate("/point")}>
          Faire le point
        </button>
        <button type="button" className="review-nudge-snooze" onClick={() => { snoozeReview(now); setSnoozed(true); }}>
          Plus tard
        </button>
      </div>
    </div>
  );
}
