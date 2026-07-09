import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PositionEditor } from "../PositionEditor";
import type { Position } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const pos: Position = { id: "p1", account_id: "cto1", ticker: "OBLI.PA", label: "ETF Oblig", shares: 5, avg_cost: 100, shares_history: [] };

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(true); });

describe("PositionEditor (correct) — classe d'actif", () => {
  it("pose l'override de classe en plus de la correction", async () => {
    render(<PositionEditor accountId="cto1" mode="correct" position={pos} currentCash={0} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Classe d'actif"), { target: { value: "bonds" } });
    fireEvent.click(screen.getByRole("button", { name: /ENREGISTRER/i }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_position_asset_class", { positionId: "p1", assetClass: "bonds" }),
    );
    expect(invokeMock).toHaveBeenCalledWith("update_position", expect.objectContaining({ positionId: "p1" }));
  });

  it("ne touche pas à la classe si elle n'a pas changé", async () => {
    render(<PositionEditor accountId="cto1" mode="correct" position={pos} currentCash={0} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /ENREGISTRER/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_position", expect.anything()));
    expect(invokeMock).not.toHaveBeenCalledWith("set_position_asset_class", expect.anything());
  });
});
