import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { BottomSheet } from "../BottomSheet";

describe("BottomSheet", () => {
  it("ne rend rien quand fermé", () => {
    render(<BottomSheet open={false} onClose={vi.fn()} label="L"><div>CONTENU</div></BottomSheet>);
    expect(screen.queryByText("CONTENU")).toBeNull();
  });
  it("rend le contenu quand ouvert + ferme au clic sur le fond", () => {
    const onClose = vi.fn();
    render(<BottomSheet open onClose={onClose} label="Choisir"><div>CONTENU</div></BottomSheet>);
    expect(screen.getByRole("dialog", { name: "Choisir" })).toBeInTheDocument();
    expect(screen.getByText("CONTENU")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("sheet-backdrop"));
    expect(onClose).toHaveBeenCalled();
  });
});
