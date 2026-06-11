import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MetricToggle, useMetricMode } from "../MetricToggle";

beforeEach(() => localStorage.clear());

function Harness() {
  const [mode, setMode] = useMetricMode();
  return <MetricToggle mode={mode} onChange={setMode} />;
}

describe("MetricToggle", () => {
  it("defaults to progression and toggles to perf, persisting to localStorage", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /perf/i }));
    expect(localStorage.getItem("scrat.dashboard.metric")).toBe("perf");
  });
});
