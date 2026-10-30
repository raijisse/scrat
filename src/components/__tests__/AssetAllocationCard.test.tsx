import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";
import { setExtraProfiles } from "../../utils/cumulStore";
import { AssetAllocationCard } from "../AssetAllocationCard";
import type { Allocation } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(true); });

const alloc: Allocation = {
  total: 10000,
  slices: [
    { asset_class: "stocks", amount: 6000, pct: 60 },
    { asset_class: "money_market", amount: 3000, pct: 30 },
  ],
  unclassified: [{ id: "per1", kind: "account", label: "PER Linxea", amount: 1000 }],
};

describe("AssetAllocationCard", () => {
  it("affiche une ligne de légende par classe + la tranche À classer", () => {
    render(<AssetAllocationCard allocation={alloc} currency="EUR" onChanged={vi.fn()} />);
    // Scope assertions to the legend list to avoid matching options in the quick-classify select
    const legend = document.querySelector(".alloc-legend") as HTMLElement;
    expect(legend).not.toBeNull();
    expect(within(legend).getByText("Actions")).toBeInTheDocument();
    expect(within(legend).getByText("Monétaire")).toBeInTheDocument();
    expect(within(legend).getByText("À classer")).toBeInTheDocument();
    expect(within(legend).getByText(/60[.,]0\s*%/)).toBeInTheDocument();
  });

  it("quick-classify : classer un compte appelle set_account_asset_class puis onChanged", async () => {
    const onChanged = vi.fn();
    render(<AssetAllocationCard allocation={alloc} currency="EUR" onChanged={onChanged} />);
    fireEvent.change(screen.getByLabelText("Classer PER Linxea"), { target: { value: "funds_euro" } });
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_account_asset_class", {
        accountId: "per1",
        assetClass: "funds_euro",
      }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("quick-classify : classer une position appelle set_position_asset_class", async () => {
    const a: Allocation = { ...alloc, unclassified: [{ id: "pos9", kind: "position", label: "ETC Or", amount: 500 }] };
    render(<AssetAllocationCard allocation={a} currency="EUR" onChanged={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Classer ETC Or"), { target: { value: "commodities" } });
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_position_asset_class", {
        positionId: "pos9",
        assetClass: "commodities",
      }),
    );
  });

  it("ne rend rien quand le total est nul", () => {
    const { container } = render(
      <AssetAllocationCard allocation={{ total: 0, slices: [], unclassified: [] }} currency="EUR" onChanged={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("lecture seule (vue cumulée) : pas de sélecteur de classe, aucune écriture possible", () => {
    setExtraProfiles(["anna"]);
    try {
      render(<AssetAllocationCard allocation={alloc} currency="EUR" onChanged={vi.fn()} />);
      expect(screen.getByText("PER Linxea")).toBeInTheDocument();
      expect(screen.queryByLabelText("Classer PER Linxea")).toBeNull();
      expect(screen.queryByText(/choisis une classe/)).toBeNull();
    } finally {
      act(() => setExtraProfiles([]));
    }
  });
});
