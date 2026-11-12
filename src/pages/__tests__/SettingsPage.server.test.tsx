import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { setPeer } from "../../utils/peer";

vi.mock("../../platform", () => ({ isTauri: true, isIOS: true, useIsPhone: () => true }));
vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({ currency: "EUR", reload: vi.fn(), currentProfile: "regis", profiles: [], households: [], accounts: [], entries: [] }),
}));
vi.mock("../../components/tour/TourProvider", () => ({ useTour: () => ({ start: vi.fn() }) }));
vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn().mockResolvedValue("EUR") }));

import { SettingsPage } from "../SettingsPage";

beforeEach(() => localStorage.clear());

describe("SettingsPage — section Serveur (app)", () => {
  it("n'affiche PLUS la section Synchronisation", () => {
    render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    expect(screen.queryByText(/Synchronisation/i)).toBeNull();
  });

  it("montre l'adresse du serveur et ouvre sa configuration, sans vocabulaire « Mac / Tailscale »", () => {
    setPeer({ url: "https://scrat.example.org", token: "tok" });
    render(<MemoryRouter><SettingsPage /></MemoryRouter>);
    expect(screen.getByText("https://scrat.example.org")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Changer de serveur" }));
    expect(screen.getByRole("dialog", { name: /serveur/i })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bMac\b|Tailscale/);
  });
});
