import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ProjectionTabs } from "../ProjectionTabs";

describe("ProjectionTabs", () => {
  it("affiche les six horizons dans l'ordre", () => {
    render(<ProjectionTabs value={0} onChange={() => {}} />);
    const group = screen.getByRole("group", { name: "Projection" });
    const labels = Array.from(group.querySelectorAll("button")).map((b) => b.textContent);
    expect(labels).toEqual(["Off", "+1a", "+2a", "+3a", "+5a", "+10a"]);
  });

  it("marque l'horizon actif", () => {
    render(<ProjectionTabs value={36} onChange={() => {}} />);
    expect(screen.getByRole("button", { name: "+3a" })).toHaveClass("on");
    expect(screen.getByRole("button", { name: "Off" })).not.toHaveClass("on");
  });

  it("appelle onChange avec le nombre de mois", () => {
    const onChange = vi.fn();
    render(<ProjectionTabs value={0} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "+5a" }));
    expect(onChange).toHaveBeenCalledWith(60);
  });

  it("désactive les boutons faute d'historique", () => {
    const onChange = vi.fn();
    render(<ProjectionTabs value={0} onChange={onChange} disabled />);
    const btn = screen.getByRole("button", { name: "+1a" });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("title", "Pas assez d'historique");
    fireEvent.click(btn);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("laisse « Off » actif même désactivé", () => {
    render(<ProjectionTabs value={0} onChange={() => {}} disabled />);
    const off = screen.getByRole("button", { name: "Off" });
    expect(off).not.toBeDisabled();
    expect(off).not.toHaveAttribute("title");
  });
});
