import { describe, it, expect } from "vitest";
import {
  computeReviewState,
  daysSinceDate,
  formatAgo,
  lastPointDate,
  REVIEW_THRESHOLD_DAYS,
} from "../utils/accountRecency";
import type { Account, Entry } from "../types";

const NOW = new Date(2026, 5, 30); // 30 juin 2026 (mois 0-indexé : 5 = juin)

function acc(id: string): Account {
  return {
    id, label: id, initial_balance: 0, target: 0, color: "#000",
    target_history: {}, envelope_type: "livret_a",
  };
}
function entry(account_id: string, date: string): Entry {
  return { id: `${account_id}-${date}`, account_id, date, contribution: 0, balance: 0 };
}

describe("daysSinceDate", () => {
  it("counts whole days from an ISO date to now", () => {
    expect(daysSinceDate("2026-06-20", NOW)).toBe(10);
    expect(daysSinceDate("2026-06-30", NOW)).toBe(0);
  });
});

describe("formatAgo", () => {
  it("formats days, weeks, months", () => {
    expect(formatAgo(3)).toBe("3 jours");
    expect(formatAgo(1)).toBe("1 jour");
    expect(formatAgo(14)).toBe("2 semaines");
    expect(formatAgo(35)).toBe("1 mois");
  });
});

describe("computeReviewState", () => {
  it("orders manual accounts oldest-first (never-saved first), live grouped after", () => {
    const accounts = [acc("livretA"), acc("pel"), acc("pea"), acc("neuf")];
    const entries = [
      entry("livretA", "2026-06-20"), // 10 j
      entry("pel", "2026-03-01"),     // ~121 j
      entry("pea", "2026-06-25"),     // 5 j, mais à positions → groupé après
    ];
    const positions = [{ account_id: "pea" }];
    const { perAccount } = computeReviewState(accounts, entries, positions, NOW);
    expect(perAccount.map((r) => r.accountId)).toEqual(["neuf", "pel", "livretA", "pea"]);
    expect(perAccount.find((r) => r.accountId === "neuf")!.daysSince).toBeNull();
    expect(perAccount.find((r) => r.accountId === "pea")!.hasLivePositions).toBe(true);
  });

  it("follows the OLDEST manual reading: one stale account triggers the reminder (calc07)", () => {
    const accounts = [acc("a"), acc("b")];
    const entries = [entry("a", "2026-06-25"), entry("b", "2026-03-01")];
    const state = computeReviewState(accounts, entries, [], NOW);
    expect(state.lastReviewDaysSince).toBe(daysSinceDate("2026-03-01", NOW));
    expect(state.staleCount).toBe(1);
    expect(state.staleForNudge).toBe(true);
  });

  it("a fresh positions account does not hide a stale manual one", () => {
    const accounts = [acc("per"), acc("pea")];
    const entries = [entry("per", "2026-01-15"), entry("pea", "2026-06-28")];
    const state = computeReviewState(accounts, entries, [{ account_id: "pea" }], NOW);
    expect(state.staleForNudge).toBe(true);
    expect(state.lastReviewDaysSince).toBeGreaterThan(100);
  });

  it("not stale while every manual reading is under the threshold", () => {
    const accounts = [acc("a"), acc("b"), acc("pea")];
    const entries = [entry("a", "2026-06-25"), entry("b", "2026-06-10"), entry("pea", "2026-01-01")];
    const state = computeReviewState(accounts, entries, [{ account_id: "pea" }], NOW);
    expect(state.lastReviewDaysSince).toBe(20);
    expect(state.staleCount).toBe(0);
    expect(state.staleForNudge).toBe(false);
  });

  it("flags staleForNudge when a manual entry is older than the threshold", () => {
    const accounts = [acc("a")];
    const entries = [entry("a", "2026-04-01")]; // ~90 j > 30
    const state = computeReviewState(accounts, entries, [], NOW);
    expect(state.lastReviewDaysSince).toBeGreaterThanOrEqual(REVIEW_THRESHOLD_DAYS);
    expect(state.staleForNudge).toBe(true);
  });

  it("returns null lastReview and not stale when there are no entries", () => {
    const state = computeReviewState([acc("a")], [], [], NOW);
    expect(state.lastReviewDaysSince).toBeNull();
    expect(state.staleForNudge).toBe(false);
  });
});

// Une seule définition du « dernier point » : l'accueil disait « Depuis ton
// point du 30 octobre » et la carte du point « Dernier point le 9 nov. ».
describe("lastPointDate", () => {
  const TODAY = "2026-11-12";
  const entries = [{ date: "2026-09-02" }, { date: "2026-10-30" }, { date: "2026-11-09" }];
  it("la dernière saisie AVANT le mois en cours : une saisie isolée ce mois-ci n'est pas un point", () => {
    expect(lastPointDate(entries, [], TODAY)).toBe("2026-10-30");
  });
  it("compte aussi les réestimations de biens", () => {
    expect(lastPointDate([{ date: "2026-10-03" }], [{ date: "2026-10-20" }], TODAY)).toBe("2026-10-20");
  });
  it("null sans saisie antérieure au mois", () => {
    expect(lastPointDate([{ date: "2026-11-02" }], [], TODAY)).toBeNull();
  });
});
