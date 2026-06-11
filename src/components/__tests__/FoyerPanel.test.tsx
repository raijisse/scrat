import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { FoyerPanel } from "../FoyerPanel";
import type { Household, TaxSaving, Profile } from "../../types";

const profiles = [{ id: "regis", name: "Régis", color: "#0f0" }, { id: "eva", name: "Eva", color: "#0ff" }] as unknown as Profile[];
const couple: Household = { id: "f1", label: "Foyer", parts: 2, declarants: [
  { profile_id: "regis", taxable_income: 45000 }, { profile_id: "eva", taxable_income: 38000 }] };
const coupleSaving: TaxSaving = { household_id: "f1", total_deductible: 2040, total_saving: 612,
  per_declarant: [{ profile_id: "regis", deductible: 1800, saving: 540 }, { profile_id: "eva", deductible: 240, saving: 72 }],
  marginal_rate: 0.30, complete: true };

describe("FoyerPanel", () => {
  it("shows the total saving and a per-declarant breakdown for a 2-declarant household", () => {
    render(<FoyerPanel household={couple} saving={coupleSaving} profiles={profiles} currency="EUR" />);
    expect(screen.getByText(/612/)).toBeInTheDocument();
    expect(screen.getByText(/Régis/)).toBeInTheDocument();
    expect(screen.getByText(/Eva/)).toBeInTheDocument();
  });

  it("renders an 'à compléter' state when the household is incomplete", () => {
    const incomplete: TaxSaving = { ...coupleSaving, complete: false, total_saving: 0 };
    render(<FoyerPanel household={couple} saving={incomplete} profiles={profiles} currency="EUR" />);
    expect(screen.getByText(/à compléter/i)).toBeInTheDocument();
  });
});
