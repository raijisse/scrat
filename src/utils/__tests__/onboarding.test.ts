import { describe, it, expect, beforeEach } from "vitest";
import { isUntouchedDemo, isOnboardingDone, markOnboardingDone, onboardingKey, tourKey, isTourDone, markTourDone } from "../onboarding";
import type { Account } from "../../types";

const demo = (id: string): Account => ({ id, label: id, initial_balance: 0, target: 0, color: "#fff", target_history: {}, envelope_type: "other" } as unknown as Account);
const SEEDED = ["livret-a", "per", "pee", "pea"].map(demo);

describe("isUntouchedDemo", () => {
  it("true for the 4 seeded accounts with no entries/positions/objective", () => {
    expect(isUntouchedDemo(SEEDED, [], [], null)).toBe(true);
  });
  it("false once there is an entry", () => {
    expect(isUntouchedDemo(SEEDED, [{ id: "e" } as never], [], null)).toBe(false);
  });
  it("false once there is a position", () => {
    expect(isUntouchedDemo(SEEDED, [], [{ id: "p" } as never], null)).toBe(false);
  });
  it("false once an objective is set", () => {
    expect(isUntouchedDemo(SEEDED, [], [], { amount: 100, target_date: null })).toBe(false);
  });
  it("false when accounts differ from the seeded set", () => {
    expect(isUntouchedDemo([demo("livret-a"), demo("custom")], [], [], null)).toBe(false);
    expect(isUntouchedDemo([demo("livret-a")], [], [], null)).toBe(false);
  });
});

describe("onboarding done flag", () => {
  beforeEach(() => localStorage.clear());
  it("round-trips per profile", () => {
    expect(isOnboardingDone("regis")).toBe(false);
    markOnboardingDone("regis");
    expect(isOnboardingDone("regis")).toBe(true);
    expect(isOnboardingDone("eva")).toBe(false);
    expect(onboardingKey("regis")).toBe("scrat-onboarding-done.regis");
  });
});

describe("tour flag", () => {
  beforeEach(() => localStorage.clear());

  it("tourKey is a single global key (not namespaced per profile)", () => {
    expect(tourKey()).toBe("scrat-tour-done");
  });

  it("isTourDone is false until markTourDone sets it", () => {
    expect(isTourDone()).toBe(false);
    markTourDone();
    expect(isTourDone()).toBe(true);
  });

  it("markTourDone is global: once set, it stays done regardless of which profile is current", () => {
    markTourDone();
    expect(isTourDone()).toBe(true);
    // No profile-scoped key was written.
    expect(localStorage.getItem("scrat-tour-done.regis")).toBeNull();
    expect(localStorage.getItem("scrat-tour-done.eva")).toBeNull();
  });

  it("the tour flag is independent from the onboarding flag", () => {
    markTourDone();
    expect(localStorage.getItem(onboardingKey("regis"))).toBeNull();
  });
});
