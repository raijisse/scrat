import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const exitCumul = vi.fn();
let mockData: Record<string, unknown>;

vi.mock("../../AppDataContext", () => ({ useAppData: () => mockData }));

import { CumulBanner } from "../CumulBanner";

const base = {
  profiles: [{ id: "regis", name: "Régis" }, { id: "anna", name: "Anna" }],
  currentProfile: "regis",
  isCumul: true,
  cumulProfiles: ["regis", "anna"],
  cumulMissing: [] as string[],
  cumulError: null as string | null,
  exitCumul,
};

describe("CumulBanner", () => {
  beforeEach(() => {
    exitCumul.mockClear();
    mockData = { ...base };
  });

  it("rien hors cumul", () => {
    mockData = { ...base, isCumul: false, cumulProfiles: ["regis"] };
    render(<CumulBanner />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("affiche les profils cumulés et la lecture seule", () => {
    render(<CumulBanner />);
    expect(screen.getByRole("status")).toHaveTextContent("Régis + Anna · vue cumulée, lecture seule");
  });

  it("le bouton revient au profil courant", () => {
    render(<CumulBanner />);
    fireEvent.click(screen.getByRole("button", { name: "Revenir à Régis" }));
    expect(exitCumul).toHaveBeenCalledTimes(1);
  });

  it("mentionne les profils indisponibles hors ligne", () => {
    mockData = { ...base, cumulMissing: ["anna"] };
    render(<CumulBanner />);
    expect(screen.getByRole("status")).toHaveTextContent("· données de Anna indisponibles hors ligne");
  });

  it("affiche l'erreur de cumul seule (cumul retombé) et la ferme localement", () => {
    mockData = { ...base, isCumul: false, cumulProfiles: ["regis"], cumulError: "Cumul impossible : Anna est en USD" };
    render(<CumulBanner />);
    expect(screen.getByRole("status")).toHaveTextContent("Cumul impossible : Anna est en USD");
    expect(screen.queryByRole("button", { name: /Revenir/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Fermer" }));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
