import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const exitCumul = vi.fn();
let isCumul = false;

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    isCumul,
    exitCumul,
    profiles: [{ id: "regis", name: "Régis" }],
    currentProfile: "regis",
  }),
}));

import { CumulGate } from "../CumulGate";

describe("CumulGate", () => {
  beforeEach(() => {
    exitCumul.mockClear();
    isCumul = false;
  });

  it("rend les enfants hors cumul", () => {
    render(<CumulGate><p>contenu</p></CumulGate>);
    expect(screen.getByText("contenu")).toBeInTheDocument();
  });

  it("en cumul : message exact, enfants absents, bouton de retour", () => {
    isCumul = true;
    render(<CumulGate><p>contenu</p></CumulGate>);
    expect(screen.getByText("Vue cumulée — sélectionne un seul profil pour accéder à cette page")).toBeInTheDocument();
    expect(screen.queryByText("contenu")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Revenir à Régis" }));
    expect(exitCumul).toHaveBeenCalledTimes(1);
  });
});
