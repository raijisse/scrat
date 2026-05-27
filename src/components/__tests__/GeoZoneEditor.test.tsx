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
});
