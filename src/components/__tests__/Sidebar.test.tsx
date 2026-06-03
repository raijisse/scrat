import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Sidebar } from "../Sidebar";
import type { ComponentProps } from "react";

function renderAt(path: string, extra?: Partial<ComponentProps<typeof Sidebar>>) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Sidebar onAddClick={() => {}} profiles={[]} currentProfile="" onProfileSwitch={() => {}} {...extra} />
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

  describe("refresh button", () => {
    it("is absent when onRefresh is not provided", () => {
      renderAt("/");
      expect(screen.queryByRole("button", { name: /rafraîchir/i })).not.toBeInTheDocument();
    });

    it("calls onRefresh on click", () => {
      const onRefresh = vi.fn();
      renderAt("/", { onRefresh });
      fireEvent.click(screen.getByRole("button", { name: /rafraîchir/i }));
      expect(onRefresh).toHaveBeenCalledTimes(1);
    });

    it("is disabled while loading", () => {
      renderAt("/", { onRefresh: () => {}, loading: true });
      expect(screen.getByRole("button", { name: /rafraîchir/i })).toBeDisabled();
    });
  });

  describe("search button", () => {
    it("is absent when onSearchClick is not provided", () => {
      renderAt("/");
      expect(screen.queryByRole("button", { name: /rechercher/i })).not.toBeInTheDocument();
    });

    it("calls onSearchClick on click", () => {
      const onSearchClick = vi.fn();
      renderAt("/", { onSearchClick });
      fireEvent.click(screen.getByRole("button", { name: /rechercher/i }));
      expect(onSearchClick).toHaveBeenCalledTimes(1);
    });
  });
});
