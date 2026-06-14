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
  it("renders the five new nav items", () => {
    renderAt("/");
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
    expect(screen.getByText("Actions & Fonds")).toBeInTheDocument();
    expect(screen.getByText("Livrets")).toBeInTheDocument();
    expect(screen.getByText("Immobilier")).toBeInTheDocument();
    expect(screen.getByText("Objectifs")).toBeInTheDocument();
  });

  it("does not show Comptes or Portfolio nav items", () => {
    renderAt("/");
    expect(screen.queryByText("Comptes")).not.toBeInTheDocument();
    expect(screen.queryByText("Portfolio")).not.toBeInTheDocument();
  });

  it("does not show Patrimoine nav item", () => {
    renderAt("/");
    expect(screen.queryByText("Patrimoine")).not.toBeInTheDocument();
  });

  it("marks the Dashboard item as active on /", () => {
    renderAt("/");
    const link = screen.getByText("Dashboard").closest("a");
    expect(link).toHaveClass("sidebar-item-active");
  });

  it("marks the Actions & Fonds item as active on /investissements", () => {
    renderAt("/investissements");
    const link = screen.getByText("Actions & Fonds").closest("a");
    expect(link).toHaveClass("sidebar-item-active");
  });

  it("marks the Immobilier item as active on /immobilier", () => {
    renderAt("/immobilier");
    const link = screen.getByText("Immobilier").closest("a");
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

  it("shows the Réglages nav item", () => {
    renderAt("/");
    expect(screen.getByText("Réglages")).toBeInTheDocument();
  });

  it("no longer renders the SCRAT brandname text", () => {
    renderAt("/");
    expect(screen.queryByText("SCRAT")).not.toBeInTheDocument();
  });

  it("renders the theme and privacy toggles in the header", () => {
    renderAt("/", { onSearchClick: () => {} });
    expect(screen.getByRole("button", { name: /Thème/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /masquer les montants|afficher les montants/i })).toBeInTheDocument();
  });
});
