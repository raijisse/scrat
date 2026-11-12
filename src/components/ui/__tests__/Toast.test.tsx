import { describe, it, expect, vi, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ToastProvider, useToast, type ToastOptions } from "../Toast";

function Trigger({ options }: { options: ToastOptions }) {
  const toast = useToast();
  return <button onClick={() => toast.show(options)}>Écrire</button>;
}

const renderWith = (options: ToastOptions) =>
  render(
    <ToastProvider>
      <Trigger options={options} />
    </ToastProvider>,
  );

afterEach(() => vi.useRealTimers());

describe("Toast — confirmation d'une écriture, avec Annuler", () => {
  it("annonce l'écriture dans une région role=status, avec Annuler", () => {
    renderWith({ message: "Relevé du 12 nov. 2026 enregistré", undo: async () => {} });
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole("button", { name: "Écrire" }));
    expect(screen.getByRole("status")).toHaveTextContent("Relevé du 12 nov. 2026 enregistré");
    expect(screen.getByRole("button", { name: "Annuler" })).toBeInTheDocument();
  });

  it("Annuler défait une fois (bouton désactivé pendant la requête), puis le dit", async () => {
    let done!: () => void;
    const undo = vi.fn(() => new Promise<void>((r) => (done = r)));
    renderWith({ message: "Relevé enregistré", undo });
    fireEvent.click(screen.getByRole("button", { name: "Écrire" }));
    const cancel = screen.getByRole("button", { name: "Annuler" });
    fireEvent.click(cancel);
    fireEvent.click(cancel);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(cancel).toBeDisabled();
    await act(async () => done());
    expect(screen.getByRole("status")).toHaveTextContent("Annulé");
    expect(screen.queryByRole("button", { name: "Annuler" })).toBeNull();
  });

  it("Annuler dit ce qui a été retiré, et le message reste aussi longtemps que celui de l'écriture", async () => {
    vi.useFakeTimers();
    renderWith({ message: "Livret A : relevé du 12 nov. 2026 enregistré", undo: async () => "Relevé de Livret A retiré" });
    fireEvent.click(screen.getByRole("button", { name: "Écrire" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    });
    expect(screen.getByRole("status")).toHaveTextContent("Relevé de Livret A retiré");
    act(() => vi.advanceTimersByTime(7_000));
    expect(screen.getByRole("status")).toHaveTextContent("Relevé de Livret A retiré");
    act(() => vi.advanceTimersByTime(2_000));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("une annulation refusée le dit, sans prétendre avoir défait", async () => {
    renderWith({ message: "Relevé enregistré", undo: () => Promise.reject(new Error("500")), undoFailed: () => "Annulation impossible." });
    fireEvent.click(screen.getByRole("button", { name: "Écrire" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    });
    expect(screen.getByRole("status")).toHaveTextContent("Annulation impossible.");
    expect(screen.getByRole("status")).not.toHaveTextContent("Annulé");
  });

  it("disparaît seul, mais pas tant que le pointeur est dessus", () => {
    vi.useFakeTimers();
    renderWith({ message: "Relevé enregistré", undo: async () => {} });
    fireEvent.click(screen.getByRole("button", { name: "Écrire" }));
    const toast = screen.getByText("Relevé enregistré").closest(".ui-toast")!;
    fireEvent.mouseEnter(toast);
    act(() => vi.advanceTimersByTime(20_000));
    expect(screen.getByRole("status")).toHaveTextContent("Relevé enregistré");
    fireEvent.mouseLeave(toast);
    act(() => vi.advanceTimersByTime(20_000));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("une nouvelle écriture remplace la confirmation précédente", () => {
    const { rerender } = renderWith({ message: "Livret A enregistré" });
    fireEvent.click(screen.getByRole("button", { name: "Écrire" }));
    rerender(
      <ToastProvider>
        <Trigger options={{ message: "PEA enregistré" }} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Écrire" }));
    expect(screen.getByRole("status")).toHaveTextContent("PEA enregistré");
    expect(screen.getByRole("status")).not.toHaveTextContent("Livret A");
  });

  it("sans fournisseur (tests, harnais) : show ne fait rien", () => {
    render(<Trigger options={{ message: "x" }} />);
    expect(() => fireEvent.click(screen.getByRole("button", { name: "Écrire" }))).not.toThrow();
  });
});
