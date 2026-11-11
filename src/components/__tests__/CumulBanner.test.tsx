import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { setOffline } from "../../utils/offline";

let mockData: Record<string, unknown>;

vi.mock("../../AppDataContext", () => ({ useAppData: () => mockData }));

import { CumulBanner } from "../CumulBanner";

const base = {
  profiles: [{ id: "regis", name: "Régis" }, { id: "anna", name: "Anna" }],
  currentProfile: "regis",
  isCumul: true,
  foyerMissing: [] as string[],
  foyerError: null as string | null,
};

describe("CumulBanner (foyer incomplet)", () => {
  beforeEach(() => {
    setOffline(false);
    mockData = { ...base };
  });

  it("foyer complet : aucun bandeau (le foyer n'est plus une lecture seule)", () => {
    render(<CumulBanner />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("mentionne les membres indisponibles hors ligne", () => {
    setOffline(true);
    mockData = { ...base, foyerMissing: ["anna"] };
    render(<CumulBanner />);
    expect(screen.getByRole("status")).toHaveTextContent("Foyer incomplet : données de Anna indisponibles hors ligne");
  });

  it("en ligne (erreur HTTP), un membre en échec est « indisponible » sans parler de hors-ligne", () => {
    mockData = { ...base, foyerMissing: ["anna"] };
    render(<CumulBanner />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("données de Anna indisponibles");
    expect(status).not.toHaveTextContent("hors ligne");
  });

  it("affiche le refus de devise et le ferme localement", () => {
    mockData = { ...base, isCumul: false, foyerError: "Foyer incomplet : Anna est en USD" };
    render(<CumulBanner />);
    expect(screen.getByRole("status")).toHaveTextContent("Anna est en USD");
    fireEvent.click(screen.getByRole("button", { name: "Fermer" }));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
