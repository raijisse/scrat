import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { FoyerPanel } from "../FoyerPanel";
import type { Household, TaxSaving, Profile, CeilingStatus } from "../../types";

const profiles = [{ id: "regis", name: "Régis", color: "#0f0" }, { id: "eva", name: "Eva", color: "#0ff" }] as unknown as Profile[];
const couple: Household = { id: "f1", label: "Foyer", parts: 2, declarants: [
  { profile_id: "regis", taxable_income: 45000 }, { profile_id: "eva", taxable_income: 38000 }] };
const coupleSaving: TaxSaving = { household_id: "f1", total_deductible: 2040, total_saving: 612,
  per_declarant: [{ profile_id: "regis", deductible: 1800, saving: 540 }, { profile_id: "eva", deductible: 240, saving: 72 }],
  marginal_rate: 0.30, complete: true };

const ceiling: CeilingStatus = {
  household_id: "f1", mutualized: false,
  per_declarant: [
    { profile_id: "regis", mode: "exact", ceiling: 8000, used: 1800, remaining: 6200, estimated: false },
    { profile_id: "eva", mode: "disabled", ceiling: null, used: 240, remaining: null, estimated: false },
  ],
  pool_ceiling: null, pool_remaining: null,
};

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

  it("shows a remaining-ceiling line for tracked declarants", () => {
    render(<FoyerPanel household={couple} saving={coupleSaving} profiles={profiles} currency="EUR" ceiling={ceiling} />);
    expect(screen.getByText(/Plafond restant/i)).toBeInTheDocument();
    expect(screen.getByText(/6\s?200/)).toBeInTheDocument();
  });

  it("shows no ceiling line when tracking is off everywhere", () => {
    const off: CeilingStatus = { ...ceiling, per_declarant: ceiling.per_declarant.map((d) => ({ ...d, mode: "disabled", ceiling: null, remaining: null })) };
    render(<FoyerPanel household={couple} saving={coupleSaving} profiles={profiles} currency="EUR" ceiling={off} />);
    expect(screen.queryByText(/Plafond restant/i)).not.toBeInTheDocument();
  });
});
