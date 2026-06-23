import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { MobileTabBar } from "../MobileTabBar";

describe("MobileTabBar", () => {
  it("rend 5 onglets, l'actif marqué selon la route", () => {
    render(<MemoryRouter initialEntries={["/investissements"]}><MobileTabBar /></MemoryRouter>);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(5);
    expect(screen.getByText("Invest").closest("a")).toHaveClass("mobile-tab-active");
    expect(screen.getByText("Accueil").closest("a")).not.toHaveClass("mobile-tab-active");
  });
});
