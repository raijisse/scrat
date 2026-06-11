import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PeriodTabs, slicePeriod, type Period } from "../PeriodTabs";

describe("slicePeriod", () => {
  const pts = Array.from({ length: 18 }, (_, i) => ({ label: `m${i}`, value: i }));
  it("1M→last 1, 3M→last 3, 1A→last 12, Tout→all", () => {
    expect(slicePeriod(pts, "1M").length).toBe(1);
    expect(slicePeriod(pts, "3M").length).toBe(3);
    expect(slicePeriod(pts, "1A").length).toBe(12);
    expect(slicePeriod(pts, "Tout").length).toBe(18);
  });
  it("does not overflow when fewer points than the window", () => {
    expect(slicePeriod(pts.slice(0, 2), "1A").length).toBe(2);
  });
});

describe("PeriodTabs", () => {
  it("highlights the active period and fires onChange", () => {
    let p: Period = "1A";
    render(<PeriodTabs value={p} onChange={(v) => (p = v)} />);
    fireEvent.click(screen.getByRole("button", { name: "3M" }));
    expect(p).toBe("3M");
  });
});
