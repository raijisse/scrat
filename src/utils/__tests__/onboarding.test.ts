import { describe, it, expect, beforeEach } from "vitest";
import { isBlankProfile, isOnboardingDone, markOnboardingDone, onboardingKey, tourKey, isTourDone, markTourDone } from "../onboarding";
import type { Account } from "../../types";

const acc = (id: string): Account => ({ id, label: id, initial_balance: 0, target: 0, color: "#fff", target_history: {}, envelope_type: "other" } as unknown as Account);

describe("isBlankProfile", () => {
  it("true for a brand-new profile: nothing at all", () => {
    expect(isBlankProfile([], [], [], null)).toBe(true);
    expect(isBlankProfile([], [], [], null, [])).toBe(true);
  });
  it("false as soon as there is an account — whatever its id (no more seeded ids)", () => {
    expect(isBlankProfile([acc("livret-a")], [], [], null)).toBe(false);
    expect(isBlankProfile([acc("3f2a-uuid")], [], [], null)).toBe(false);
  });
  it("false once there is an entry, a position, a property or an objective", () => {
    expect(isBlankProfile([], [{ id: "e" } as never], [], null)).toBe(false);
    expect(isBlankProfile([], [], [{ id: "p" } as never], null)).toBe(false);
    expect(isBlankProfile([], [], [], { amount: 100, target_date: null })).toBe(false);
    expect(isBlankProfile([], [], [], null, [{ id: "house" } as never])).toBe(false);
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
