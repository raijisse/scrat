import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const toggle = vi.fn();
const switchProfile = vi.fn();
vi.mock("../../../PrivacyContext", () => ({ usePrivacy: () => ({ hidden: false, toggle }) }));
vi.mock("../../../AppDataContext", () => ({ useAppData: () => ({
  profiles: [{ id: "regis", name: "Régis", color: "#a78bfa" }, { id: "eva", name: "Eva", color: "#34d399" }],
  currentProfile: "regis", switchProfile, cumulProfiles: ["regis"], toggleProfileInCumul: () => {},
}) }));

import { MobileTopBar } from "../MobileTopBar";

beforeEach(() => { toggle.mockClear(); switchProfile.mockClear(); });

describe("MobileTopBar", () => {
  it("titre + actions ; recherche + confidentialité + profil câblés", () => {
    const onSearch = vi.fn();
    render(<MemoryRouter initialEntries={["/investissements"]}><MobileTopBar onSearch={onSearch} /></MemoryRouter>);
    expect(screen.getByRole("heading")).toHaveTextContent("Actions & Fonds");
    fireEvent.click(screen.getByRole("button", { name: /rechercher/i }));
    expect(onSearch).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /masquer les montants/i }));
    expect(toggle).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /changer de profil/i }));
    // la feuille profil s'ouvre ; on choisit Eva (bouton, pas menuitem)
    fireEvent.click(screen.getByRole("button", { name: /eva/i }));
    expect(switchProfile).toHaveBeenCalledWith("eva");
  });
});
