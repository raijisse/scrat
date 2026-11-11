import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { PrivacyProvider, PRIVACY_KEY } from "../../PrivacyContext";
import { useMoney, MASK } from "../money";
import { formatCurrency } from "../../utils";

function wrapper({ children }: { children: ReactNode }) {
  return <PrivacyProvider>{children}</PrivacyProvider>;
}

describe("useMoney", () => {
  it("formats the amount when visible", () => {
    localStorage.clear();
    const { result } = renderHook(() => useMoney(), { wrapper });
    expect(result.current(1234, "EUR")).toContain("234");
    expect(result.current(1234, "EUR")).toContain("€");
  });

  it("returns the fixed mask when hidden", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    const { result } = renderHook(() => useMoney(), { wrapper });
    expect(result.current(1234, "EUR")).toBe(MASK);
    expect(result.current(9_000_000, "USD")).toBe(MASK);
  });

  it("defaults currency to EUR", () => {
    localStorage.clear();
    const { result } = renderHook(() => useMoney(), { wrapper });
    expect(result.current(10)).toContain("€");
  });
});

// Le backend renvoie -0.0 pour une somme vide (Immobilier sans bien, PER sans
// versement) : « −0 € » s'affichait dès le premier lancement.
describe("formatCurrency — jamais de zéro signé", () => {
  const minus = /[-−]/;

  it("-0 s'affiche sans signe", () => {
    expect(formatCurrency(-0)).not.toMatch(minus);
    expect(formatCurrency(-0)).toBe(formatCurrency(0));
  });

  it("un négatif qui s'arrondit à 0 s'affiche « 0 € »", () => {
    expect(formatCurrency(-0.4)).toBe(formatCurrency(0));
    expect(formatCurrency(-0.4, "USD")).toBe(formatCurrency(0, "USD"));
  });

  it("un vrai négatif garde son signe", () => {
    expect(formatCurrency(-1)).toMatch(minus);
    expect(formatCurrency(-1250)).toMatch(minus);
  });

  it("useMoney ne laisse pas passer -0 non plus", () => {
    localStorage.clear();
    const { result } = renderHook(() => useMoney(), { wrapper });
    expect(result.current(-0)).not.toMatch(minus);
  });
});
