import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TourProvider } from "../../components/tour/TourProvider";
import { TourPanel } from "../../components/tour/TourPanel";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const reload = vi.fn();
let hidden = false;
const toggle = vi.fn(() => { hidden = !hidden; });
vi.mock("../../AppDataContext", () => ({ useAppData: () => ({ currency: "EUR", reload, currentProfile: "regis", profiles: [], households: [] }) }));
vi.mock("../../PrivacyContext", () => ({ usePrivacy: () => ({ hidden, toggle }) }));

import { SettingsPage } from "../SettingsPage";

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(true); reload.mockReset(); localStorage.clear(); hidden = false; toggle.mockClear(); });

describe("SettingsPage", () => {
  it("renders the three rubriques", () => {
    render(<SettingsPage />);
    expect(screen.getByText("Apparence")).toBeInTheDocument();
    expect(screen.getByText("Confidentialité")).toBeInTheDocument();
    expect(screen.getByText("Régional")).toBeInTheDocument();
  });

  // La charte fixe la police : plus de sélecteur, et une ancienne préférence
  // stockée ne doit plus rien poser en inline sur <html>.
  it("ne propose plus de choix de police et ignore l'ancienne clé scrat-font", () => {
    localStorage.setItem("scrat-font", "inter");
    render(<SettingsPage />);
    expect(screen.queryByLabelText("Police")).not.toBeInTheDocument();
    expect(document.documentElement.style.getPropertyValue("--font-family")).toBe("");
  });

  it("changing the currency invokes set_currency then reloads", async () => {
    render(<SettingsPage />);
    fireEvent.change(screen.getByLabelText("Devise"), { target: { value: "USD" } });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_currency", { currency: "USD" }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });

  it("the privacy switch reflects and toggles the context", () => {
    render(<SettingsPage />);
    const sw = screen.getByRole("switch", { name: /masquer les montants/i });
    expect(sw).toHaveAttribute("aria-checked", "false");
    fireEvent.click(sw);
    expect(toggle).toHaveBeenCalled();
  });

  it("renders a 'Revoir le tour' button that starts the tour", () => {
    render(<MemoryRouter><TourProvider><SettingsPage /><TourPanel /></TourProvider></MemoryRouter>);
    const btn = screen.getByText("Revoir le tour");
    expect(btn).toHaveAttribute("data-tour", "settings-replay");
    fireEvent.click(btn);
    expect(screen.getByText("Ta vue d'ensemble")).toBeInTheDocument();
  });
});
