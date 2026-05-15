import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { EntryFormModal } from "../EntryFormModal";

describe("EntryFormModal", () => {
  it("renders null when closed", () => {
    const { container } = render(
      <EntryFormModal open={false} onClose={() => {}}>
        <div>content</div>
      </EntryFormModal>,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders content when open", () => {
    render(
      <EntryFormModal open={true} onClose={() => {}}>
        <div>form content</div>
      </EntryFormModal>,
    );
    expect(screen.getByText("form content")).toBeInTheDocument();
  });

  it("calls onClose on close-button click", () => {
    const onClose = vi.fn();
    render(
      <EntryFormModal open={true} onClose={onClose}>
        <div>content</div>
      </EntryFormModal>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Fermer" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose on backdrop click", () => {
    const onClose = vi.fn();
    render(
      <EntryFormModal open={true} onClose={onClose}>
        <div>content</div>
      </EntryFormModal>,
    );
    fireEvent.click(screen.getByTestId("modal-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
