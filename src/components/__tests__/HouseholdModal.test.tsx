import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { HouseholdModal } from "../HouseholdModal";
import { setInvokeImpl } from "../../invoke-adapter";
import type { Profile } from "../../types";

const profiles = [
  { id: "regis", name: "Régis", color: "#0f0" },
  { id: "eva", name: "Eva", color: "#0ff" },
] as unknown as Profile[];

describe("HouseholdModal", () => {
  it("lets you pick declarant profiles and shows an income field per picked declarant", () => {
    render(<HouseholdModal profiles={profiles} household={null} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.click(screen.getByLabelText(/Régis/));
    expect(screen.getByLabelText(/revenu.*Régis/i)).toBeInTheDocument();
  });

  it("derives parts from couple + children", () => {
    render(<HouseholdModal profiles={profiles} household={null} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.click(screen.getByLabelText(/Régis/));
    fireEvent.click(screen.getByLabelText(/Eva/));
    const parts = screen.getByLabelText(/parts/i) as HTMLInputElement;
    expect(parts.value).toBe("2");
  });

  it("constrains income (min 0) and parts (min 0.5) inputs at entry", () => {
    render(<HouseholdModal profiles={profiles} household={null} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.click(screen.getByLabelText(/Régis/));
    expect(screen.getByLabelText(/revenu.*Régis/i)).toHaveAttribute("min", "0");
    expect(screen.getByLabelText(/parts/i)).toHaveAttribute("min", "0.5");
  });

  it("keeps the modal open and surfaces the backend error when set_household rejects", async () => {
    setInvokeImpl(() => Promise.reject("revenu imposable négatif"));
    const onClose = vi.fn();
    const onSaved = vi.fn();
    render(<HouseholdModal profiles={profiles} household={null} onClose={onClose} onSaved={onSaved} />);
    fireEvent.click(screen.getByLabelText(/Régis/));
    fireEvent.click(screen.getByText(/Enregistrer/));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/revenu imposable négatif/));
    expect(onClose).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("shows a ceiling-mode select per picked declarant and an amount field only in exact mode", () => {
    render(<HouseholdModal profiles={profiles} household={null} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.click(screen.getByLabelText(/Régis/));
    const select = screen.getByLabelText(/Suivi du plafond.*Régis/i) as HTMLSelectElement;
    expect(select).toBeInTheDocument();
    expect(screen.queryByLabelText(/Plafond disponible.*Régis/i)).not.toBeInTheDocument();
    fireEvent.change(select, { target: { value: "exact" } });
    expect(screen.getByLabelText(/Plafond disponible.*Régis/i)).toBeInTheDocument();
  });

  it("has a mutualisation toggle", () => {
    render(<HouseholdModal profiles={profiles} household={null} onClose={() => {}} onSaved={() => {}} />);
    expect(screen.getByLabelText(/Mutualiser les plafonds/i)).toBeInTheDocument();
  });
});
