import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { AmountInput } from "../AmountInput";
import { PrivacyProvider, PRIVACY_KEY } from "../../../PrivacyContext";

function Controlled({ onChange }: { onChange: (raw: string, n: number) => void }) {
  const [v, setV] = useState("");
  return <AmountInput aria-label="Montant" value={v} onChange={(raw, n) => { setV(raw); onChange(raw, n); }} />;
}

describe("AmountInput", () => {
  it("ouvre le clavier décimal et propose « OK » comme touche Entrée", () => {
    render(<AmountInput aria-label="Montant" value="" onChange={() => {}} />);
    const input = screen.getByLabelText("Montant");
    expect(input).toHaveAttribute("type", "text");
    expect(input).toHaveAttribute("inputmode", "decimal");
    expect(input).toHaveAttribute("enterkeyhint", "done");
    expect(input).toHaveClass("amount-input");
  });

  it("accepte la virgule : « 12,50 » donne 12.5", () => {
    const spy = vi.fn();
    render(<Controlled onChange={spy} />);
    fireEvent.change(screen.getByLabelText("Montant"), { target: { value: "12,50" } });
    expect(spy).toHaveBeenLastCalledWith("12,50", 12.5);
    expect(screen.getByLabelText("Montant")).toHaveValue("12,50");
  });

  it("signale une saisie illisible, pas un champ vide", () => {
    const { rerender } = render(<AmountInput aria-label="Montant" value="" onChange={() => {}} />);
    expect(screen.getByLabelText("Montant")).not.toHaveAttribute("aria-invalid", "true");
    rerender(<AmountInput aria-label="Montant" value="12a" onChange={() => {}} />);
    expect(screen.getByLabelText("Montant")).toHaveAttribute("aria-invalid", "true");
  });

  it("mode confidentialité : un montant pré-rempli est masqué jusqu'à ce qu'on le retape", () => {
    // Régression e2e : en mode confidentialité, l'étape du point et la feuille
    // « Opération › Correction » affichaient le solde en clair dans le champ.
    localStorage.setItem(PRIVACY_KEY, "hidden");
    try {
      const spy = vi.fn();
      function Prefilled() {
        const [v, setV] = useState("17 500,00");
        return <AmountInput aria-label="Montant" value={v} onChange={(raw, n) => { setV(raw); spy(raw, n); }} />;
      }
      render(<PrivacyProvider><Prefilled /></PrivacyProvider>);
      const input = screen.getByLabelText("Montant");
      expect(input).toHaveClass("amount-input--masked");
      fireEvent.change(input, { target: { value: "18 000" } });
      expect(input).not.toHaveClass("amount-input--masked");
      expect(spy).toHaveBeenLastCalledWith("18 000", 18000);
    } finally {
      localStorage.removeItem(PRIVACY_KEY);
    }
  });

  it("hors mode confidentialité, ou champ vide : rien n'est masqué", () => {
    render(<PrivacyProvider><AmountInput aria-label="Montant" value="12,50" onChange={() => {}} /></PrivacyProvider>);
    expect(screen.getByLabelText("Montant")).not.toHaveClass("amount-input--masked");
    localStorage.setItem(PRIVACY_KEY, "hidden");
    try {
      render(<PrivacyProvider><AmountInput aria-label="Vide" value="" onChange={() => {}} /></PrivacyProvider>);
      expect(screen.getByLabelText("Vide")).not.toHaveClass("amount-input--masked");
    } finally {
      localStorage.removeItem(PRIVACY_KEY);
    }
  });

  it("laisse passer className, enterKeyHint et les autres attributs", () => {
    render(<AmountInput aria-label="Montant" value="" onChange={() => {}} className="ui-input" enterKeyHint="next" placeholder="0,00" />);
    const input = screen.getByLabelText("Montant");
    expect(input).toHaveClass("amount-input", "ui-input");
    expect(input).toHaveAttribute("enterkeyhint", "next");
    expect(input).toHaveAttribute("placeholder", "0,00");
  });

  describe("signed : un retrait se tape sur iPhone (clavier décimal sans touche moins)", () => {
    function Signed({ initial = "", onChange }: { initial?: string; onChange?: (raw: string, n: number) => void }) {
      const [v, setV] = useState(initial);
      return (
        <label>
          Dont versé
          <AmountInput signed value={v} onChange={(raw, n) => { setV(raw); onChange?.(raw, n); }} />
        </label>
      );
    }

    it("sans signed : pas de bouton ±", () => {
      render(<AmountInput aria-label="Montant" value="" onChange={() => {}} />);
      expect(screen.queryByRole("button", { name: "Montant négatif" })).toBeNull();
    });

    it("le bouton ± passe le montant en négatif, puis le rend positif", () => {
      const spy = vi.fn();
      render(<Signed initial="250" onChange={spy} />);
      const sign = screen.getByRole("button", { name: "Montant négatif" });
      expect(sign).toHaveAttribute("aria-pressed", "false");
      fireEvent.click(sign);
      expect(spy).toHaveBeenLastCalledWith("-250", -250);
      expect(sign).toHaveAttribute("aria-pressed", "true");
      fireEvent.click(sign);
      expect(spy).toHaveBeenLastCalledWith("250", 250);
      expect(sign).toHaveAttribute("aria-pressed", "false");
    });

    it("champ vide : le signe attend les chiffres, sans marquer le champ invalide", () => {
      render(<Signed />);
      fireEvent.click(screen.getByRole("button", { name: "Montant négatif" }));
      const input = screen.getByLabelText(/Dont versé/);
      expect(input).toHaveValue("-");
      expect(input).not.toHaveAttribute("aria-invalid");
      expect(input).toHaveFocus();
    });

    it("zéro pré-rempli : ± laisse le signe seul, les chiffres suivent", () => {
      const spy = vi.fn();
      render(<Signed initial="0,00" onChange={spy} />);
      const sign = screen.getByRole("button", { name: "Montant négatif" });
      fireEvent.click(sign);
      expect(screen.getByLabelText(/Dont versé/)).toHaveValue("-");
      fireEvent.click(sign);
      expect(screen.getByLabelText(/Dont versé/)).toHaveValue("");
    });

    it("le libellé englobant vise le champ, pas le bouton", () => {
      render(<Signed initial="12" />);
      expect(screen.getByLabelText(/Dont versé/).tagName).toBe("INPUT");
    });

    it("garde le focus dans le champ (le clavier iOS reste ouvert)", () => {
      render(<Signed initial="12" />);
      const input = screen.getByLabelText(/Dont versé/);
      input.focus();
      const sign = screen.getByRole("button", { name: "Montant négatif" });
      const down = fireEvent.pointerDown(sign);
      expect(down).toBe(false); // preventDefault : le bouton ne prend pas le focus
      fireEvent.click(sign);
      expect(input).toHaveFocus();
    });
  });
});
