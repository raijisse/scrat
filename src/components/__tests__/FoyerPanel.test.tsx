import { describe, it, expect } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { FoyerPanel } from "../FoyerPanel";
import { setInvokeImpl } from "../../invoke-adapter";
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

  it("zero-state: shows hint text and no '− 0' when total_deductible is 0", () => {
    const zeroSaving: TaxSaving = { ...coupleSaving, total_deductible: 0, total_saving: 0 };
    render(<FoyerPanel household={couple} saving={zeroSaving} profiles={profiles} currency="EUR" />);
    expect(screen.getByText(/Aucun versement déductible/i)).toBeInTheDocument();
    expect(screen.queryByText(/−\s*0/)).not.toBeInTheDocument();
    expect(screen.queryByText(/versés en déductible/i)).not.toBeInTheDocument();
  });

  it("zero-state: simulator block is still rendered when total_deductible is 0", () => {
    const zeroSaving: TaxSaving = { ...coupleSaving, total_deductible: 0, total_saving: 0 };
    render(<FoyerPanel household={couple} saving={zeroSaving} profiles={profiles} currency="EUR" />);
    expect(screen.getByLabelText(/Simuler un versement/i)).toBeInTheDocument();
  });

  it("l'économie est une estimation d'impôt : ni « − » devant, ni couleur de perf", () => {
    const { container } = render(<FoyerPanel household={couple} saving={coupleSaving} profiles={profiles} currency="EUR" />);
    expect(screen.getByText(/Économie d'impôt estimée/)).toBeInTheDocument();
    expect(screen.queryByText(/−\s*612/)).toBeNull();
    expect(container.querySelector(".money-pos")).toBeNull();
  });

  it("le simulateur demande l'économie au serveur pour le montant saisi", async () => {
    const calls: unknown[] = [];
    setInvokeImpl((cmd: string, args?: unknown) => {
      calls.push([cmd, args]);
      return Promise.resolve({ saving: 410, marginal_rate: 0.41, deductible_capped: false });
    });
    render(<FoyerPanel household={couple} saving={coupleSaving} profiles={profiles} currency="EUR" />);
    fireEvent.change(screen.getByLabelText(/Simuler un versement/i), { target: { value: "1 000" } });
    await waitFor(() => expect(calls).toContainEqual(["simulate_per_contribution", { householdId: "f1", extra: 1000 }]));
    expect(await screen.findByText("410")).toBeInTheDocument();
  });
});
