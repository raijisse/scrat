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

  // Regression: "Non classé" was not an option, so the select showed its first
  // option (Amérique du Nord) while the state stayed "Non classé". Picking that
  // zone fired no change, and saving stored "Non classé" behind a "4 zones" badge.
  it("shows an unclassified asset as Non classé and blocks saving until a zone is picked", () => {
    const onSave = vi.fn();
    render(
      <GeoZoneEditor
        ticker="DCAM.PA"
        current={[{ zone: "Non classé", weight: 1 }]}
        onSave={onSave}
        onReset={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const select = screen.getByLabelText("Zone") as HTMLSelectElement;
    expect(select.value).toBe("Non classé");
    expect(screen.getByText("Enregistrer").closest("button")).toBeDisabled();
    fireEvent.change(select, { target: { value: "Amérique du Nord" } });
    fireEvent.click(screen.getByText("Enregistrer"));
    expect(onSave).toHaveBeenCalledWith("DCAM.PA", [{ zone: "Amérique du Nord", weight: 1 }]);
  });

  it("keeps Non classé visible when splitting an unclassified asset", () => {
    render(
      <GeoZoneEditor
        ticker="DCAM.PA"
        current={[{ zone: "Non classé", weight: 1 }]}
        onSave={vi.fn()}
        onReset={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("Répartir sur plusieurs zones"));
    expect((screen.getAllByRole("combobox")[0] as HTMLSelectElement).value).toBe("Non classé");
  });

  it("lets a split that holds Non classé be repaired", () => {
    const onSave = vi.fn();
    render(
      <GeoZoneEditor
        ticker="DCAM.PA"
        current={[
          { zone: "Non classé", weight: 0.7 },
          { zone: "Europe", weight: 0.3 },
        ]}
        onSave={onSave}
        onReset={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const first = screen.getAllByRole("combobox")[0] as HTMLSelectElement;
    expect(first.value).toBe("Non classé");
    expect(screen.getByText("Enregistrer").closest("button")).toBeDisabled();
    fireEvent.change(first, { target: { value: "Amérique du Nord" } });
    fireEvent.click(screen.getByText("Enregistrer"));
    expect(onSave).toHaveBeenCalledWith("DCAM.PA", [
      { zone: "Amérique du Nord", weight: 0.7 },
      { zone: "Europe", weight: 0.3 },
    ]);
  });
});
