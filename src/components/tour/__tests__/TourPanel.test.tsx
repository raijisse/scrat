import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TourProvider, useTour } from "../TourProvider";
import { TourPanel } from "../TourPanel";

const ANCHORS = ["dashboard-perf", "nav-sections", "add-entry", "foyer-per", "objectif-lt", "privacy-toggle", "settings-replay"];
function Anchors() { return <>{ANCHORS.map((a) => <div key={a} data-tour={a} />)}</>; }
function Starter() {
  const t = useTour();
  return <button onClick={() => t.start("regis")}>start</button>;
}
const renderPanel = () =>
  render(<MemoryRouter><TourProvider><Anchors /><Starter /><TourPanel /></TourProvider></MemoryRouter>);

beforeEach(() => localStorage.clear());

describe("TourPanel", () => {
  it("renders nothing while the tour is inactive", () => {
    renderPanel();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the first step (title, 1/7, no Précédent)", () => {
    renderPanel();
    fireEvent.click(screen.getByText("start"));
    expect(screen.getByText("Ta vue d'ensemble")).toBeInTheDocument();
    expect(screen.getByText("1 / 7")).toBeInTheDocument();
    expect(screen.queryByText("Précédent")).toBeNull();
    expect(screen.getByText("Suivant")).toBeInTheDocument();
  });

  it("Suivant advances and reveals Précédent", () => {
    renderPanel();
    fireEvent.click(screen.getByText("start"));
    fireEvent.click(screen.getByText("Suivant"));
    expect(screen.getByText("Rangé par enveloppe")).toBeInTheDocument();
    expect(screen.getByText("Précédent")).toBeInTheDocument();
  });

  it("shows Terminer on the last step and closes on click", () => {
    renderPanel();
    fireEvent.click(screen.getByText("start"));
    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByText("Suivant"));
    expect(screen.getByText("Terminer")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Terminer"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Passer closes the tour and sets the flag", () => {
    renderPanel();
    fireEvent.click(screen.getByText("start"));
    fireEvent.click(screen.getByText("Passer"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(localStorage.getItem("scrat-tour-done.regis")).toBe("true");
  });
});
