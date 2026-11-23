import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("../../platform", () => ({ isTauri: false, isIOS: false, useIsPhone: () => false }));
vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    profiles: [{ id: "camille", name: "Camille", color: "" }], currency: "EUR", addProfile: vi.fn(),
    accounts: [], entries: [], properties: [], propertyUpdates: [], allPositions: [],
    loading: false, reload: vi.fn(), offlineNoData: false, dueOccurrences: [],
  }),
}));
vi.mock("../../utils/reviewReminder", () => ({ useReviewReminder: () => {} }));
const scrollToAnchor = vi.fn((_id: string) => () => {});
vi.mock("../shell/scrollToAnchor", () => ({ scrollToAnchor: (id: string) => scrollToAnchor(id) }));

import { AppShell } from "../AppShell";

function renderShell(at = "/") {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<><Link to="/fiscalite#sortie">net de sortie</Link><Link to="/fiscalite">fiscalité</Link><Link to="/?groupe=x">filtre</Link></>} />
          <Route path="/fiscalite" element={<p>page fiscalité</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  scrollToAnchor.mockClear();
  window.scrollY = 400;
  window.scrollTo = vi.fn() as typeof window.scrollTo;
});

describe("AppShell — défilement au changement de page", () => {
  it("un lien vers une carte (#ancre) défile jusqu'à elle, sans remonter d'abord", () => {
    renderShell();
    vi.mocked(window.scrollTo).mockClear();
    fireEvent.click(screen.getByText("net de sortie"));
    expect(screen.getByText("page fiscalité")).toBeInTheDocument();
    expect(scrollToAnchor).toHaveBeenCalledWith("sortie");
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it("une page sans ancre repart du haut", () => {
    renderShell();
    vi.mocked(window.scrollTo).mockClear();
    fireEvent.click(screen.getByText("fiscalité"));
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
    expect(scrollToAnchor).not.toHaveBeenCalled();
  });

  it("adresse profonde avec ancre (rechargement) : défile aussi", () => {
    renderShell("/fiscalite#surveiller");
    expect(scrollToAnchor).toHaveBeenCalledWith("surveiller");
  });

  it("un filtre (?groupe=…) ne fait pas remonter", () => {
    renderShell();
    vi.mocked(window.scrollTo).mockClear();
    fireEvent.click(screen.getByText("filtre"));
    expect(window.scrollTo).not.toHaveBeenCalled();
  });
});
