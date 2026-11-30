import { describe, it, expect, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { PrivacyProvider, PRIVACY_KEY } from "../../../PrivacyContext";
import { Money } from "../../Money";
import { Card, CardFoot, CardHeader } from "../Card";
import { Badge, Chip, DeltaChip } from "../Chip";
import { PerfStat } from "../PerfStat";
import { GrowthSplit, Legend, StackedBar } from "../StackedBar";
import { Gauge } from "../Gauge";
import { KpiStrip, KpiTile } from "../KpiTile";
import { EmptyState } from "../EmptyState";
import { Avatar, AvatarStack } from "../Avatar";
import { Callout } from "../Callout";
import { KeyValueList } from "../KeyValueList";
import { Narrative, RichText } from "../RichText";
import { ReadingDate } from "../ReadingDate";
import { Glyph } from "../Glyph";

const sp = (s: string | null | undefined) => (s ?? "").replace(/[  ]/g, " ");
const wrap = (ui: ReactNode) => render(<PrivacyProvider>{ui}</PrivacyProvider>);

beforeEach(() => localStorage.clear());

describe("Money — étendu sans casser l'existant", () => {
  it("garde le rendu historique sans props (num + className)", () => {
    const { container } = wrap(<Money value={54645} className="num-sm" />);
    expect(container.firstElementChild).toHaveClass("num", "num-sm");
    expect(container.firstElementChild?.className).toBe("num num-sm");
  });

  it("taille, ton, signe et centimes", () => {
    const { container } = wrap(<Money value={6278.15} size="hero" tone="pos" signed decimals={2} />);
    const el = container.firstElementChild!;
    expect(el).toHaveClass("money-hero", "money-pos");
    expect(sp(el.textContent)).toBe("+6 278,15€");
    expect(el.querySelector(".cur")?.textContent).toBe("€");
  });

  it("tone auto suit le signe ; zéro arrondi reste neutre", () => {
    const { container } = wrap(
      <>
        <Money value={-243} tone="auto" />
        <Money value={0.3} tone="auto" signed />
      </>,
    );
    const [neg, zero] = Array.from(container.children);
    expect(neg).toHaveClass("money-neg");
    expect(zero).toHaveClass("money-neutral");
    expect(sp(zero.textContent)).toBe("0€");
  });

  it("confidentialité : masque, ni signe ni couleur qui trahisse le montant", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    const { container } = wrap(<Money value={-243} tone="auto" signed />);
    expect(container.textContent).toBe("••••€");
    expect(container.firstElementChild).toHaveClass("money-neutral");
  });
});

describe("Card", () => {
  it("rend une section, son en-tête, son action et son pied", () => {
    wrap(
      <Card variant="hero" stretch aria-label="Héros">
        <CardHeader title="À surveiller" sub="Ce qui demande ton attention" action={<a href="/fiscalite">Fiscalité</a>} />
        <CardFoot>pied</CardFoot>
      </Card>,
    );
    const card = screen.getByLabelText("Héros");
    expect(card.tagName).toBe("SECTION");
    expect(card).toHaveClass("ui-card", "ui-card--hero", "ui-card--stretch");
    expect(screen.getByRole("heading", { level: 2, name: "À surveiller" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Fiscalité" })).toBeInTheDocument();
    expect(screen.getByText("pied")).toHaveClass("ui-card-foot");
  });
});

describe("Chip, DeltaChip, Badge", () => {
  it("une variation de patrimoine reste neutre, signée", () => {
    const { container } = wrap(<DeltaChip value={48926.36} />);
    const chip = container.firstElementChild!;
    expect(chip).toHaveClass("ui-chip--neutral");
    expect(chip.querySelector(".money-pos, .money-neg")).toBeNull();
    expect(sp(chip.textContent)).toBe("+48 926€");
  });

  it("variantes et icône", () => {
    const { container } = wrap(<Chip variant="warn" icon="alert" num size="sm">Plafond atteint</Chip>);
    expect(container.firstElementChild).toHaveClass("ui-chip", "ui-chip--warn", "ui-chip--num", "ui-chip--sm");
    expect(container.querySelector("[data-glyph='alert']")).not.toBeNull();
  });

  it("badge de compteur", () => {
    wrap(<Badge variant="accent" label="11 relevés à faire">11</Badge>);
    expect(screen.getByLabelText("11 relevés à faire")).toHaveClass("ui-badge--accent");
  });
});

describe("PerfStat — la règle d'honnêteté rendue", () => {
  const pea = { gain_eur: 5543.55, gain_pct: 52, return_annualized: 19.41, return_cumulative: 38.96, return_span_days: 677 };
  const ytd = { gain_eur: 4752.49, gain_pct: 12.2, return_annualized: 13.43, return_cumulative: 11.45, return_span_days: 314 };

  it("hero : depuis le …, %/an seulement au-delà d'un an, gain en € (« cumulé » dans le title)", () => {
    const { container } = wrap(<PerfStat layout="hero" label="Rendement des placements" stat={pea} asOf="2026-11-11" />);
    const text = sp(container.textContent);
    expect(text).toContain("Rendement des placements");
    expect(text).toContain("+39,0 %");
    expect(text).toContain("depuis le 3 janv. 2025 · +19,4 %/an");
    expect(text).not.toContain("cumulé");
    expect(text).not.toContain("soit");
    expect(container.querySelector("[title]")?.getAttribute("title")).toContain("cumulé depuis le 3 janv. 2025");
    expect(text).toContain("+5 544€");
    expect(container.querySelector(".ui-perf-pct--pos")).not.toBeNull();
  });

  it("sous un an : pas de %/an", () => {
    const { container } = wrap(<PerfStat layout="inline" stat={ytd} asOf="2026-11-11" />);
    expect(sp(container.textContent)).toContain("depuis le 1er janv. 2026");
    expect(container.textContent).not.toContain("/an");
  });

  it("cell : deux lignes, durée en mois", () => {
    const { container } = wrap(<PerfStat layout="cell" stat={pea} asOf="2026-11-11" />);
    expect(sp(container.querySelector(".ui-perf-sub")?.textContent)).toBe("en 22 mois · +19,4 %/an");
    expect(container.firstElementChild).toHaveClass("ui-perf--end");
  });

  it("absent : « — · non réévalué » (ou le motif donné)", () => {
    const { container, rerender } = wrap(<PerfStat layout="cell" stat={undefined} />);
    expect(container.textContent).toBe("—non réévalué");
    rerender(<PrivacyProvider><PerfStat layout="cell" stat={null} emptyLabel="taux réglementé" /></PrivacyProvider>);
    expect(container.textContent).toBe("—taux réglementé");
  });

  it("foyer (taux non additifs) : le gain seul", () => {
    const { container } = wrap(<PerfStat layout="hero" stat={{ gain_eur: 6278, gain_pct: 10, return_cumulative: null, return_span_days: null }} periodLabel="en 2026" />);
    expect(sp(container.textContent)).toBe("+6 278€en 2026");
    expect(container.textContent).not.toContain("%");
  });
});

describe("StackedBar, Legend, GrowthSplit", () => {
  it("largeurs proportionnelles, parts nulles retirées, résumé accessible", () => {
    const { container } = wrap(
      <StackedBar label="Répartition" segments={[{ value: 3, kind: "seq-1" }, { value: 0, kind: "seq-2" }, { value: -1, kind: "loss" }]} />,
    );
    expect(screen.getByRole("img", { name: "Répartition" })).toBeInTheDocument();
    const segs = container.querySelectorAll(".ui-bar-seg");
    expect(segs).toHaveLength(2);
    expect((segs[0] as HTMLElement).style.flexGrow).toBe("3");
    expect((segs[1] as HTMLElement).style.flexGrow).toBe("1");
  });

  it("la décomposition du héros : épargne versée, prêt remboursé à part, comptes ajoutés hachurés, valorisation verte", () => {
    const { container } = wrap(<GrowthSplit parts={{ epargne: 14544, pret: 6210, ajoutes: 16853, valorisation: 11319, delta: 48926 }} />);
    expect(container.querySelector(".ui-bar-seg--added")).not.toBeNull();
    expect(container.querySelector(".ui-bar-seg--gain")).not.toBeNull();
    expect(container.querySelector(".ui-bar-seg--savings2")).not.toBeNull();
    const text = sp(container.textContent);
    // Libellés courts : les quatre parts tiennent sur une rangée au téléphone.
    expect(text).toContain("Épargne14 544€");
    expect(text).toContain("Prêt6 210€");
    expect(text).toContain("Ajouts16 853€");
    expect(text).toContain("Valorisation+11 319€");
    expect(container.querySelector(".ui-legend--split")).not.toBeNull();
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Épargne versée 30 %, Prêt remboursé 13 %, Comptes ajoutés au suivi 34 %, Valorisation 23 %",
    );
  });

  it("valorisation négative : rouge ; part nulle absente de la légende", () => {
    const { container } = wrap(<GrowthSplit parts={{ epargne: 567, pret: 0, ajoutes: 0, valorisation: -17, delta: 550 }} />);
    expect(container.querySelector(".ui-bar-seg--loss")).not.toBeNull();
    expect(container.textContent).not.toContain("Ajouts");
    expect(container.textContent).not.toContain("Prêt");
    expect(container.querySelector(".money-neg")).not.toBeNull();
  });

  it("légende avec valeur libre", () => {
    wrap(<Legend items={[{ kind: "seq-1", label: "Immobilier", value: "49 %" }]} />);
    expect(screen.getByText("Immobilier")).toBeInTheDocument();
    expect(screen.getByText("49 %")).toHaveClass("num");
  });
});

describe("Gauge", () => {
  it("progressbar bornée, ambre réservé au plafond atteint", () => {
    const { container } = wrap(<Gauge value={130} tone="full" label="Plafond du LEP" start="Plafond atteint" end="10 000 €" />);
    const bar = screen.getByRole("progressbar", { name: "Plafond du LEP" });
    expect(bar).toHaveAttribute("aria-valuenow", "100");
    expect(bar).toHaveClass("ui-gauge--full");
    expect((container.querySelector(".ui-gauge > i") as HTMLElement).style.width).toBe("100%");
    expect(screen.getByText("10 000 €")).toBeInTheDocument();
  });

  it("segments : des parts posées bout à bout sur la piste, la somme bornée à la piste", () => {
    const { container } = wrap(
      <Gauge value={55} label="Objectif 2026" segments={[{ value: 30, kind: "savings" }, { value: 80, kind: "gain" }]} />,
    );
    expect(screen.getByRole("progressbar", { name: "Objectif 2026" })).toHaveAttribute("aria-valuenow", "55");
    const parts = [...container.querySelectorAll<HTMLElement>(".ui-gauge > i")];
    expect(parts.map((p) => p.className)).toEqual(["ui-bar-seg--savings", "ui-bar-seg--gain"]);
    expect(parts.map((p) => [p.style.left, p.style.width])).toEqual([["0%", "30%"], ["30%", "70%"]]);
  });
});

describe("KpiStrip, KpiTile", () => {
  it("rend libellés, valeurs et sous-textes", () => {
    wrap(
      <>
        <KpiStrip items={[{ label: "Versé net", value: <Money value={17674} />, sub: "depuis l'ouverture" }, { label: "Plus-value", value: "+5 928 €" }]} />
        <KpiTile label="Impôt latent" value={<Money value={1851} size="lg" />} sub="PEA · CTO" />
      </>,
    );
    expect(screen.getByText("Versé net").tagName).toBe("DT");
    expect(screen.getByText("depuis l'ouverture")).toHaveClass("ui-kpi-sub");
    expect(screen.getByText("Impôt latent").closest(".ui-kpi-card")).not.toBeNull();
  });

  it("une définition passe dans l'icône d'info du libellé, pas sous le chiffre", () => {
    wrap(
      <>
        <KpiStrip items={[{ label: "Versé net", value: "17 674 €", info: "Versements moins retraits, depuis l'ouverture." }]} />
        <KpiTile label="Valeur nette de sortie" value="249 289 €" info="Si tout était retiré aujourd'hui." />
      </>,
    );
    expect(screen.getByRole("button", { name: "Versé net : définition" })).toHaveAttribute("title", "Versements moins retraits, depuis l'ouverture.");
    expect(screen.getByRole("button", { name: "Valeur nette de sortie : définition" })).toHaveAttribute("title", "Si tout était retiré aujourd'hui.");
    expect(document.querySelector(".ui-kpi-sub")).toBeNull();
  });
});

describe("EmptyState, Callout, KeyValueList, Avatar, Glyph", () => {
  it("état vide avec action", () => {
    wrap(<EmptyState title="Fais ton premier point" body="Un relevé suffit." action={<button>Faire le point</button>} />);
    expect(screen.getByText("Fais ton premier point")).toHaveClass("ui-empty-title");
    expect(screen.getByRole("button", { name: "Faire le point" })).toBeInTheDocument();
  });

  it("encadré et liste clé-valeur", () => {
    wrap(
      <>
        <Callout tone="warn">Date à renseigner</Callout>
        <KeyValueList rows={[{ label: "Régime", value: "PEA" }, { label: "Net", value: "1 €", total: true }]} />
      </>,
    );
    expect(screen.getByRole("note")).toHaveClass("ui-callout--warn");
    expect(screen.getByText("Net").closest(".ui-kv-row")).toHaveClass("ui-kv-row--total");
  });

  it("avatars : initiale, décoratif sauf demande", () => {
    const { container } = wrap(
      <>
        <Avatar name="camille" labelled />
        <AvatarStack names={["Camille", "Sam"]} size={22} />
      </>,
    );
    expect(screen.getByRole("img", { name: "camille" }).textContent).toBe("C");
    const stack = container.querySelector(".ui-av-stack")!;
    expect(stack.querySelectorAll(".ui-av--solid")).toHaveLength(1);
    expect(stack.querySelectorAll(".ui-av--soft")).toHaveLength(1);
  });

  it("icône décorative par défaut, annoncée avec un titre", () => {
    const { container } = render(<><Glyph name="alert" /><Glyph name="check" title="Fait" /></>);
    expect(container.querySelector("[data-glyph='alert']")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("img", { name: "Fait" })).toBeInTheDocument();
  });
});

describe("RichText, Narrative", () => {
  const parts = ["En octobre, ton patrimoine a pris ", { money: 1088, signed: true }, " : ", { money: 927 }, " épargnés."];

  it("chaque montant passe par <Money>", () => {
    const { container } = wrap(<Narrative parts={parts} size="lg" />);
    expect(container.firstElementChild).toHaveClass("ui-narrative", "ui-narrative--lg");
    expect(container.querySelectorAll(".ui-rich-num")).toHaveLength(2);
    expect(sp(container.textContent)).toBe("En octobre, ton patrimoine a pris +1 088€ : 927€ épargnés.");
  });

  it("confidentialité : les montants se masquent, le texte reste", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    const { container } = wrap(<RichText parts={parts} />);
    expect(container.textContent).toContain("En octobre, ton patrimoine a pris ");
    expect(container.textContent).not.toMatch(/\d/);
  });
});

describe("ReadingDate — relevé en ambre au-delà de deux mois", () => {
  it.each([
    ["2026-10-03", false, "3 oct. 2026"],
    ["2026-01-03", true, "3 janv. 2026"],
    ["2025-12-03", true, "3 déc. 2025"],
  ])("%s", (date, stale, label) => {
    const { container } = render(<ReadingDate date={date} today="2026-11-11" />);
    const el = container.querySelector("time")!;
    expect(el).toHaveAttribute("datetime", date);
    expect(el.textContent).toBe(label);
    expect(el.classList.contains("ui-reading--stale")).toBe(stale);
  });

  it("jamais saisi", () => {
    render(<ReadingDate date={null} today="2026-11-11" />);
    expect(screen.getByText("jamais")).toBeInTheDocument();
  });
});
