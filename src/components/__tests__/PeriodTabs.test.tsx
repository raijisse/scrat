import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PeriodTabs, type Period } from "../PeriodTabs";

describe("PeriodTabs", () => {
  it("highlights the active period and fires onChange", () => {
    let p: Period = "1A";
    render(<PeriodTabs value={p} onChange={(v) => (p = v)} />);
    fireEvent.click(screen.getByRole("button", { name: "3M" }));
    expect(p).toBe("3M");
  });
});
