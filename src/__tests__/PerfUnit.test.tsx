import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PerfUnitProvider, usePerfUnit } from "../PerfUnitContext";

function H() {
  const { unit, toggleUnit } = usePerfUnit();
  return <button onClick={toggleUnit}>{unit}</button>;
}

describe("PerfUnitContext", () => {
  beforeEach(() => { localStorage.clear(); });

  it("defaults pct, toggles to eur, persists", () => {
    render(<PerfUnitProvider><H /></PerfUnitProvider>);
    expect(screen.getByRole("button").textContent).toBe("pct");
    fireEvent.click(screen.getByRole("button"));
    expect(localStorage.getItem("scrat.perf.unit")).toBe("eur");
    expect(screen.getByRole("button").textContent).toBe("eur");
  });

  it("toggles back to pct from eur and persists", () => {
    render(<PerfUnitProvider><H /></PerfUnitProvider>);
    fireEvent.click(screen.getByRole("button")); // pct → eur
    fireEvent.click(screen.getByRole("button")); // eur → pct
    expect(localStorage.getItem("scrat.perf.unit")).toBe("pct");
    expect(screen.getByRole("button").textContent).toBe("pct");
  });

  it("reads stored eur on mount", () => {
    localStorage.setItem("scrat.perf.unit", "eur");
    render(<PerfUnitProvider><H /></PerfUnitProvider>);
    expect(screen.getByRole("button").textContent).toBe("eur");
  });

  it("usePerfUnit without provider defaults to pct (no throw)", () => {
    render(<H />);
    expect(screen.getByRole("button").textContent).toBe("pct");
  });
});
