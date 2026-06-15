import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TourProvider, useTour } from "../TourProvider";

// All 7 anchors present → steps don't auto-skip. Steps 1 & 2 share "/" anchors here.
const ANCHORS = ["dashboard-perf", "nav-sections", "add-entry", "foyer-per", "objectif-lt", "privacy-toggle", "settings-replay"];
function AllAnchors() {
  return <>{ANCHORS.map((a) => <div key={a} data-tour={a} data-testid={`anchor-${a}`} />)}</>;
}
function Harness() {
  const t = useTour();
  return (
    <div>
      <span data-testid="state">{t.active ? `active:${t.index}` : "inactive"}</span>
      <button onClick={() => t.start("regis")}>start</button>
      <button onClick={() => t.next()}>next</button>
      <button onClick={() => t.prev()}>prev</button>
      <button onClick={() => t.close()}>close</button>
    </div>
  );
}
const renderTour = (extra?: React.ReactNode) =>
  render(<MemoryRouter><TourProvider><AllAnchors />{extra}<Harness /></TourProvider></MemoryRouter>);

beforeEach(() => localStorage.clear());

describe("TourProvider", () => {
  it("starts inactive, then start() activates at index 0", () => {
    renderTour();
    expect(screen.getByTestId("state")).toHaveTextContent("inactive");
    fireEvent.click(screen.getByText("start"));
    expect(screen.getByTestId("state")).toHaveTextContent("active:0");
  });

  it("next() advances, prev() goes back, bounded at 0", () => {
    renderTour();
    fireEvent.click(screen.getByText("start"));
    fireEvent.click(screen.getByText("next"));
    expect(screen.getByTestId("state")).toHaveTextContent("active:1");
    fireEvent.click(screen.getByText("prev"));
    expect(screen.getByTestId("state")).toHaveTextContent("active:0");
    fireEvent.click(screen.getByText("prev"));
    expect(screen.getByTestId("state")).toHaveTextContent("active:0");
  });

  it("next() on the last step closes the tour and sets the per-profile flag", () => {
    renderTour();
    fireEvent.click(screen.getByText("start"));
    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByText("next")); // 0→6 (last)
    expect(screen.getByTestId("state")).toHaveTextContent("active:6");
    fireEvent.click(screen.getByText("next")); // past last → close
    expect(screen.getByTestId("state")).toHaveTextContent("inactive");
    expect(localStorage.getItem("scrat-tour-done.regis")).toBe("true");
  });

  it("close() deactivates and sets the flag", () => {
    renderTour();
    fireEvent.click(screen.getByText("start"));
    fireEvent.click(screen.getByText("close"));
    expect(screen.getByTestId("state")).toHaveTextContent("inactive");
    expect(localStorage.getItem("scrat-tour-done.regis")).toBe("true");
  });

  it("rings the current step's anchor and moves the ring on next()", async () => {
    renderTour();
    fireEvent.click(screen.getByText("start"));
    await waitFor(() => expect(screen.getByTestId("anchor-dashboard-perf")).toHaveClass("tour-ring"));
    fireEvent.click(screen.getByText("next"));
    await waitFor(() => expect(screen.getByTestId("anchor-nav-sections")).toHaveClass("tour-ring"));
    expect(screen.getByTestId("anchor-dashboard-perf")).not.toHaveClass("tour-ring");
  });

  it("skips a step whose anchor never mounts", () => {
    vi.useFakeTimers();
    // Only the step-0 anchor exists; step 1's anchor is absent → should auto-skip to step 2.
    render(<MemoryRouter><TourProvider><div data-tour="dashboard-perf" /><Harness /></TourProvider></MemoryRouter>);
    fireEvent.click(screen.getByText("start"));        // index 0 (anchor present)
    act(() => { fireEvent.click(screen.getByText("next")); }); // index 1 (anchor absent)
    expect(screen.getByTestId("state")).toHaveTextContent("active:1");
    act(() => { vi.advanceTimersByTime(900); });        // timeout fires → graceful skip
    expect(screen.getByTestId("state")).toHaveTextContent("active:2");
    vi.useRealTimers();
  });
});
