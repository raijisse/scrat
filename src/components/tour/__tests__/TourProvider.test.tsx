import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TourProvider, findAnchor, useTour } from "../TourProvider";

/** Une navigation de bureau complète + l'œil + le bouton des Réglages : aucune étape ne saute. */
function Shell() {
  return (
    <>
      <nav className="sb-nav">
        {["/", "/patrimoine", "/fiscalite", "/objectifs"].map((p) => <a key={p} href={p} data-testid={`nav-${p}`}>{p}</a>)}
      </nav>
      <a className="sb-point" href="/point" data-testid="nav-point">point</a>
      <button data-tour="privacy-toggle" data-testid="privacy">œil</button>
      <button data-tour="settings-replay" data-testid="replay">revoir</button>
    </>
  );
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
const renderTour = (shell = <Shell />) =>
  render(<MemoryRouter><TourProvider>{shell}<Harness /></TourProvider></MemoryRouter>);

beforeEach(() => localStorage.clear());

describe("findAnchor", () => {
  it("prend le premier sélecteur qui trouve un élément visible", () => {
    document.body.innerHTML = `
      <div class="tabbar"><a href="/patrimoine" id="tab"></a></div>
      <nav class="sb-nav"><a href="/patrimoine" id="side"></a></nav>`;
    const side = document.getElementById("side") as HTMLElement & { checkVisibility?: () => boolean };
    expect(findAnchor({ anchors: ['.sb-nav a[href="/patrimoine"]', '.tabbar a[href="/patrimoine"]'] })?.id).toBe("side");
    // Sidebar masquée (téléphone) : on passe à la barre d'onglets.
    side.checkVisibility = () => false;
    expect(findAnchor({ anchors: ['.sb-nav a[href="/patrimoine"]', '.tabbar a[href="/patrimoine"]'] })?.id).toBe("tab");
    document.body.innerHTML = "";
  });
});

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

  it("next() on the last step closes the tour and sets the flag", () => {
    renderTour();
    fireEvent.click(screen.getByText("start"));
    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByText("next"));
    expect(screen.getByTestId("state")).toHaveTextContent("active:6");
    fireEvent.click(screen.getByText("next"));
    expect(screen.getByTestId("state")).toHaveTextContent("inactive");
    expect(localStorage.getItem("scrat-tour-done")).toBe("true");
  });

  it("close() deactivates and sets the flag", () => {
    renderTour();
    fireEvent.click(screen.getByText("start"));
    fireEvent.click(screen.getByText("close"));
    expect(screen.getByTestId("state")).toHaveTextContent("inactive");
    expect(localStorage.getItem("scrat-tour-done")).toBe("true");
  });

  it("entoure l'entrée de navigation de chaque page, puis « Faire le point »", async () => {
    renderTour();
    fireEvent.click(screen.getByText("start"));
    await waitFor(() => expect(screen.getByTestId("nav-/")).toHaveClass("tour-ring"));
    fireEvent.click(screen.getByText("next"));
    await waitFor(() => expect(screen.getByTestId("nav-/patrimoine")).toHaveClass("tour-ring"));
    expect(screen.getByTestId("nav-/")).not.toHaveClass("tour-ring");
    fireEvent.click(screen.getByText("next"));
    await waitFor(() => expect(screen.getByTestId("nav-point")).toHaveClass("tour-ring"));
  });

  it("au téléphone, vise la barre d'onglets", async () => {
    renderTour(
      <nav className="tabbar">
        {["/", "/patrimoine", "/point"].map((p) => <a key={p} href={p} data-testid={`tab-${p}`}>{p}</a>)}
      </nav>,
    );
    fireEvent.click(screen.getByText("start"));
    await waitFor(() => expect(screen.getByTestId("tab-/")).toHaveClass("tour-ring"));
    fireEvent.click(screen.getByText("next"));
    fireEvent.click(screen.getByText("next"));
    await waitFor(() => expect(screen.getByTestId("tab-/point")).toHaveClass("tour-ring"));
  });

  it("skips a step whose anchor never mounts", () => {
    vi.useFakeTimers();
    // Seule l'accueil existe : l'étape 2 (Patrimoine) saute d'elle-même.
    renderTour(<nav className="sb-nav"><a href="/">accueil</a></nav>);
    fireEvent.click(screen.getByText("start"));
    act(() => { fireEvent.click(screen.getByText("next")); });
    expect(screen.getByTestId("state")).toHaveTextContent("active:1");
    act(() => { vi.advanceTimersByTime(900); });
    expect(screen.getByTestId("state")).toHaveTextContent("active:2");
    vi.useRealTimers();
  });
});
