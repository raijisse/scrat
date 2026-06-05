import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { PrivacyProvider, PRIVACY_KEY } from "../../PrivacyContext";
import { useMoney, MASK } from "../money";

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
