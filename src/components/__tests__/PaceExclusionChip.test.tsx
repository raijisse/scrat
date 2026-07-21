import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PaceExclusionChip } from "../PaceExclusionChip";
import type { PaceMonth } from "../../types";

const invokeMock = vi.fn().mockResolvedValue(true);
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
// useMoney rend un formateur simple
vi.mock("../../utils/money", () => ({ useMoney: () => (n: number) => `${Math.round(n)} €` }));

beforeEach(() => invokeMock.mockClear());

const excluded: { accountId: string; pm: PaceMonth } = {
  accountId: "livret-a",
  pm: { month: "2026-05", contribution: 3200, excluded: true, auto: true },
};

describe("PaceExclusionChip", () => {
  it("n'affiche rien si aucun mois exclu", () => {
    const { container } = render(
      <PaceExclusionChip items={[]} currency="EUR" onChange={() => {}} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("affiche le mois exclu et appelle set_pace_override au clic sur rétablir", async () => {
    const onChange = vi.fn();
    render(
      <PaceExclusionChip
        items={[excluded]}
        currency="EUR"
        onChange={onChange}
      />,
    );
    expect(screen.getByText(/exceptionnel/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /rétablir/i }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_pace_override", {
        accountId: "livret-a",
        month: "2026-05",
        included: true,
      }),
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
  });
});
