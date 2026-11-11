import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { getPeer } from "../../utils/peer";

vi.mock("../../platform", () => ({ isTauri: true, isIOS: true }));
vi.mock("../../AppDataContext", () => ({ useAppData: () => ({ currency: "EUR", reload: vi.fn(), currentProfile: "regis", profiles: [], households: [] }) }));
vi.mock("../../PrivacyContext", () => ({ usePrivacy: () => ({ hidden: false, toggle: vi.fn() }) }));
vi.mock("../../components/tour/TourProvider", () => ({ useTour: () => ({ start: vi.fn() }) }));
vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn().mockResolvedValue("EUR") }));

import { SettingsPage } from "../SettingsPage";

beforeEach(() => localStorage.clear());

describe("SettingsPage — section Serveur (iOS)", () => {
  it("n'affiche PLUS la section Synchronisation", () => {
    render(<SettingsPage />);
    expect(screen.queryByText(/Synchronisation/i)).toBeNull();
  });
  it("affiche une section Serveur et enregistre l'URL+token", () => {
    render(<SettingsPage />);
    expect(screen.getByText(/Serveur/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/URL du Mac/i), { target: { value: "https://mac.tail.ts.net" } });
    fireEvent.change(screen.getByLabelText(/Token/i), { target: { value: "tok9" } });
    fireEvent.click(screen.getByRole("button", { name: /enregistrer/i }));
    expect(getPeer()).toEqual({ url: "https://mac.tail.ts.net", token: "tok9" });
  });
});
