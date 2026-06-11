import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { HouseholdModal } from "../HouseholdModal";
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
});
