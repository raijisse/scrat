import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

let phone = false;
vi.mock("../../platform", () => ({ isTauri: false, isIOS: false, useIsPhone: () => phone }));
let offlineNoData = false;
let dueOccurrences: { plan_id: string; date: string }[] = [];
vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    profiles: [{ id: "camille", name: "Camille", color: "" }], currency: "EUR", addProfile: vi.fn(),
    accounts: [{ id: "a", label: "Livret A", envelope_type: "livret_a" }],
    entries: [{ id: "e", account_id: "a", date: "2000-01-01", contribution: 0, balance: 0 }],
    properties: [], propertyUpdates: [], allPositions: [],
    loading: false, reload: vi.fn(), offlineNoData, dueOccurrences,
  }),
}));
vi.mock("../../utils/reviewReminder", () => ({ useReviewReminder: () => {} }));

import { AppShell } from "../AppShell";

function renderShell() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<p>page d'accueil</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => { phone = false; offlineNoData = false; dueOccurrences = []; localStorage.clear(); });

describe("AppShell — un seul shell responsive", () => {
  it("bureau : sidebar, pas de barre d'onglets ni d'en-tête compact", () => {
    const { container } = renderShell();
    expect(container.querySelector(".sb")).not.toBeNull();
    expect(container.querySelector(".tabbar")).toBeNull();
    expect(container.querySelector(".topbar")).toBeNull();
    expect(screen.getByText("page d'accueil")).toBeInTheDocument();
  });

  it("téléphone : en-tête compact + barre d'onglets à cinq entrées, Point au centre avec son badge", () => {
    phone = true;
    const { container } = renderShell();
    expect(container.querySelector(".sb")).toBeNull();
    expect(container.querySelector(".topbar")).not.toBeNull();
    const tabs = within(screen.getByRole("navigation", { name: "Navigation principale" })).getAllByRole("link");
    // Quatre liens et « Plus » (Marchés, Fiscalité & foyer, Abonnements) : Point reste au centre.
    expect(tabs.map((t) => t.getAttribute("href"))).toEqual(["/", "/patrimoine", "/point", "/objectifs"]);
    expect(screen.getByRole("button", { name: "Plus" })).toBeInTheDocument();
    expect(tabs[2]).toHaveAccessibleName("Faire le point, 1 à mettre à jour");
    expect(tabs[0]).toHaveClass("tab-on");
  });

  it("le badge du point compte les comptes pas mis à jour ce mois-ci", () => {
    renderShell();
    expect(screen.getByRole("link", { name: "Faire le point, 1 à mettre à jour" })).toBeInTheDocument();
  });

  it("échéances à confirmer : une pastille sur l'Accueil, au bureau comme au téléphone", () => {
    renderShell();
    expect(screen.getByRole("link", { name: "Accueil" })).toBeInTheDocument();
    dueOccurrences = [{ plan_id: "p1", date: "2026-11-05" }, { plan_id: "p2", date: "2026-11-10" }];
    const { unmount } = renderShell();
    expect(screen.getByRole("link", { name: "Accueil, 2 à confirmer" })).toHaveTextContent("2");
    unmount();
    phone = true;
    renderShell();
    expect(screen.getByRole("link", { name: "Accueil, 2 à confirmer" })).toHaveClass("tab");
  });

  it("⌘K ouvre la palette", () => {
    renderShell();
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.getByRole("combobox")).toBeInTheDocument();
  });

  it("iOS sans données ni Mac : écran de secours à la place de la page", () => {
    offlineNoData = true;
    renderShell();
    expect(screen.getByText("Serveur injoignable")).toBeInTheDocument();
    expect(screen.queryByText("page d'accueil")).toBeNull();
  });
});
