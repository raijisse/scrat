import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const switchProfile = vi.fn();
vi.mock("../../../AppDataContext", () => ({ useAppData: () => ({
  profiles: [{ id: "regis", name: "Régis", color: "#a78bfa" }, { id: "eva", name: "Eva", color: "#34d399" }],
  currentProfile: "regis", switchProfile,
}) }));

import { ProfileSheet } from "../ProfileSheet";

beforeEach(() => switchProfile.mockClear());

describe("ProfileSheet", () => {
  it("liste les profils et bascule au clic", () => {
    const onClose = vi.fn();
    render(<ProfileSheet open onClose={onClose} />);
    expect(screen.getByRole("dialog", { name: /profil/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /eva/i }));
    expect(switchProfile).toHaveBeenCalledWith("eva");
    expect(onClose).toHaveBeenCalled();
  });
});
