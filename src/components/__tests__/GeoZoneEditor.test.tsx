import { describe, it, expect, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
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

// Audit du 23/11/2026 (S3) : le bouton discret du pied effaçait sans rien
// demander, 60 % + 60 % devenait 50/50 sans le dire, un champ vidé redevenait 0.
describe("GeoZoneEditor — pied, total, saisie", () => {
  const split = [
    { zone: "Amérique du Nord" as const, weight: 0.6 },
    { zone: "Europe" as const, weight: 0.4 },
  ];
  const editor = (over: Partial<React.ComponentProps<typeof GeoZoneEditor>> = {}) => {
    const props = { ticker: "WPEA.PA", current: split, onSave: vi.fn(), onReset: vi.fn(), onClose: vi.fn(), canReset: true, ...over };
    render(<GeoZoneEditor {...props} />);
    return props;
  };
  const foot = () => document.querySelector(".ui-sheet-foot, .pat-sheet-foot") as HTMLElement;

  it("le pied est « Annuler | Enregistrer » ; Annuler ferme sans rien écrire", () => {
    const p = editor();
    expect([...foot().querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Annuler", "Enregistrer"]);
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(p.onClose).toHaveBeenCalled();
    expect(p.onReset).not.toHaveBeenCalled();
    expect(p.onSave).not.toHaveBeenCalled();
  });

  it("« Réinitialiser » est dans le corps, et seulement s'il y a des zones à soi", () => {
    const p = editor();
    const reset = screen.getByRole("button", { name: "Réinitialiser" });
    expect(foot().contains(reset)).toBe(false);
    fireEvent.click(reset);
    expect(p.onReset).toHaveBeenCalledWith("WPEA.PA");
    cleanup();
    editor({ canReset: false });
    expect(screen.queryByRole("button", { name: "Réinitialiser" })).toBeNull();
  });

  it("le total se lit en direct ; à 120 %, il est signalé et rien ne s'enregistre", () => {
    const p = editor();
    const total = () => screen.getByTestId("geo-total");
    expect(total()).toHaveTextContent(/^100\s%$/);
    expect(total()).not.toHaveAttribute("data-off");
    fireEvent.change(screen.getByLabelText("Part 2 en %"), { target: { value: "60" } });
    expect(total()).toHaveTextContent(/^120\s%$/);
    expect(total()).toHaveAttribute("data-off");
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Part 1 en %"), { target: { value: "40" } });
    expect(total()).toHaveTextContent(/^100\s%$/);
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(p.onSave).toHaveBeenCalledWith("WPEA.PA", [
      { zone: "Amérique du Nord", weight: 0.4 },
      { zone: "Europe", weight: 0.6 },
    ]);
  });

  it("un pourcentage vidé reste vide pendant la saisie", () => {
    editor();
    const pct = screen.getByLabelText("Part 2 en %") as HTMLInputElement;
    fireEvent.change(pct, { target: { value: "" } });
    expect(pct.value).toBe("");
    expect(screen.getByTestId("geo-total")).toHaveTextContent(/^60\s%$/);
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    fireEvent.change(pct, { target: { value: "40" } });
    expect(pct.value).toBe("40");
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeEnabled();
  });

  it("des parts enregistrées au tiers font bien 100 %", () => {
    editor({ current: [
      { zone: "Amérique du Nord", weight: 1 / 3 },
      { zone: "Europe", weight: 1 / 3 },
      { zone: "Japon", weight: 1 / 3 },
    ] });
    expect(screen.getByTestId("geo-total")).toHaveTextContent(/^100\s%$/);
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeEnabled();
  });
});
