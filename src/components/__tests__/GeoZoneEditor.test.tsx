import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { GeoZoneEditor } from "../GeoZoneEditor";

describe("GeoZoneEditor", () => {
  it("saves a single-zone assignment", () => {
    const onSave = vi.fn();
    render(
      <GeoZoneEditor
        ticker="ESE.PA"
        current={[{ zone: "Amérique du Nord", weight: 1 }]}
        onSave={onSave}
        onReset={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Zone"), { target: { value: "Europe" } });
    fireEvent.click(screen.getByText("Enregistrer"));
    expect(onSave).toHaveBeenCalledWith("ESE.PA", [{ zone: "Europe", weight: 1 }]);
  });

  it("carries an advanced-mode edit back when toggling to single mode", () => {
    const onSave = vi.fn();
    render(
      <GeoZoneEditor
        ticker="WPEA.PA"
        current={[
          { zone: "Amérique du Nord", weight: 0.7 },
          { zone: "Europe", weight: 0.3 },
        ]}
        onSave={onSave}
        onReset={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    // Starts in advanced mode (current.length > 1). Change the first row's zone.
    const firstSelect = screen.getAllByRole("combobox")[0];
    fireEvent.change(firstSelect, { target: { value: "Chine" } });
    // Toggle back to single mode, then save.
    fireEvent.click(screen.getByText("Revenir à une seule zone"));
    fireEvent.click(screen.getByText("Enregistrer"));
    // Must reflect the edited zone, not the original "Amérique du Nord".
    expect(onSave).toHaveBeenCalledWith("WPEA.PA", [{ zone: "Chine", weight: 1 }]);
  });
});
