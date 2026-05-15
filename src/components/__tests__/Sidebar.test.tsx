import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Sidebar } from "../Sidebar";

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Sidebar onAddClick={() => {}} profiles={[]} currentProfile="" onProfileSwitch={() => {}} />
    </MemoryRouter>,
  );
}

describe("Sidebar", () => {
  it("renders all five nav items", () => {
    renderAt("/");
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
    expect(screen.getByText("Comptes")).toBeInTheDocument();
    expect(screen.getByText("Portfolio")).toBeInTheDocument();
    expect(screen.getByText("Patrimoine")).toBeInTheDocument();
    expect(screen.getByText("Badges")).toBeInTheDocument();
  });

  it("marks the Dashboard item as active on /", () => {
    renderAt("/");
    const link = screen.getByText("Dashboard").closest("a");
    expect(link).toHaveClass("sidebar-item-active");
  });

  it("marks the Portfolio item as active on /portfolio", () => {
    renderAt("/portfolio");
    const link = screen.getByText("Portfolio").closest("a");
    expect(link).toHaveClass("sidebar-item-active");
  });

  it("exposes an Add button", () => {
    renderAt("/");
    expect(screen.getByRole("button", { name: /Ajouter/i })).toBeInTheDocument();
  });
});
