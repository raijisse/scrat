import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AmountInput, Check, Field } from "..";

describe("Field", () => {
  it("relie le libellé au champ sans id fourni (getByLabelText)", () => {
    render(
      <Field label="Libellé">
        <input className="ui-input" />
      </Field>,
    );
    const input = screen.getByLabelText("Libellé");
    expect(input.tagName).toBe("INPUT");
    expect(input).toHaveClass("ui-input");
    expect(input.id).not.toBe("");
  });

  it("garde l'id du champ et le htmlFor donné", () => {
    render(
      <Field label="Code d'accès" htmlFor="login-token">
        <input id="login-token" className="ui-input" />
      </Field>,
    );
    expect(screen.getByLabelText("Code d'accès").id).toBe("login-token");
  });

  it("l'indice décrit le champ, sans entrer dans son nom", () => {
    render(
      <Field label="Adresse du serveur" hint="Avec https://.">
        <input className="ui-input" />
      </Field>,
    );
    const input = screen.getByLabelText("Adresse du serveur");
    expect(input).toHaveAccessibleDescription("Avec https://.");
    expect(input).toHaveAccessibleName("Adresse du serveur");
  });

  it("une erreur rend le champ invalide, dite en rouge (ui-field-error)", () => {
    render(
      <Field label="Montant" error="Montant illisible.">
        <AmountInput className="ui-input" value="12" onChange={() => {}} />
      </Field>,
    );
    const input = screen.getByLabelText("Montant");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Montant illisible.");
    expect(screen.getByText("Montant illisible.")).toHaveClass("ui-field-error");
  });

  it("un enfant qui n'est pas le champ (montant et sa devise) se relie par htmlFor", () => {
    render(
      <Field label="Revenu" htmlFor="rev">
        <span className="hh-amount">
          <AmountInput id="rev" className="ui-input" value="" onChange={() => {}} />
          <span aria-hidden="true">€</span>
        </span>
      </Field>,
    );
    expect(screen.getByLabelText("Revenu").tagName).toBe("INPUT");
  });
});

describe("Check", () => {
  it("case à cocher libellée, avec son indice", () => {
    const onChange = vi.fn();
    render(<Check checked={false} onChange={onChange} hint="Couple marié ou pacsé.">Mutualiser</Check>);
    const box = screen.getByRole("checkbox", { name: /Mutualiser/ });
    fireEvent.click(box);
    expect(onChange).toHaveBeenCalledWith(true);
    expect(screen.getByText("Couple marié ou pacsé.")).toHaveClass("ui-field-hint");
  });
});
