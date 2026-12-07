import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PrivacyProvider, PRIVACY_KEY } from "../../../PrivacyContext";
import { Segmented } from "../Segmented";
import { Tabs } from "../Tabs";
import { Button, IconButton } from "../Button";
import { DataTable, Cell2, type Column } from "../DataTable";
import { InsightItem, InsightList } from "../InsightItem";
import { Sheet } from "../Sheet";
import { PageHeader } from "../PageHeader";
import { InfoTip } from "../InfoTip";
import { Money } from "../../Money";
import { applyScale } from "../../../utils/appearance";
import type { Insight } from "../../../utils/alerts";

beforeEach(() => localStorage.clear());

describe("Segmented — role=tablist, flèches", () => {
  function Periods({ onChange = () => {} }: { onChange?: (v: string) => void }) {
    const [v, setV] = useState<"1M" | "3M" | "YTD">("YTD");
    return (
      <Segmented
        label="Période"
        value={v}
        onChange={(n) => {
          setV(n);
          onChange(n);
        }}
        options={[{ value: "1M", label: "1M" }, { value: "3M", label: "3M", disabled: true }, { value: "YTD", label: "2026" }]}
      />
    );
  }

  it("expose l'option active et une seule tabulation", () => {
    render(<Periods />);
    expect(screen.getByRole("tablist", { name: "Période" })).toBeInTheDocument();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.getAttribute("aria-selected"))).toEqual(["false", "false", "true"]);
    expect(tabs.map((t) => t.tabIndex)).toEqual([-1, -1, 0]);
  });

  it("clic et flèches changent la valeur en sautant l'option désactivée", () => {
    const onChange = vi.fn();
    render(<Periods onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole("tab", { name: "2026" }), { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("1M");
    expect(screen.getByRole("tab", { name: "1M" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("tab", { name: "1M" }), { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("YTD");
    fireEvent.click(screen.getByRole("tab", { name: "1M" }));
    expect(screen.getByRole("tab", { name: "1M" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "3M" })).toBeDisabled();
  });
});

describe("Tabs", () => {
  it("onglets soulignés, compteur, Fin/Début", () => {
    const onChange = vi.fn();
    render(
      <Tabs label="Sections" value="pos" onChange={onChange}
        items={[{ value: "pos", label: "Positions", count: 3, panelId: "p1" }, { value: "ops", label: "Opérations" }]} />,
    );
    const first = screen.getByRole("tab", { name: /Positions/ });
    expect(first).toHaveAttribute("aria-controls", "p1");
    expect(first.textContent).toBe("Positions3");
    fireEvent.keyDown(first, { key: "End" });
    expect(onChange).toHaveBeenCalledWith("ops");
  });
});

describe("Button, IconButton", () => {
  it("réutilise les classes .btn-* et la hauteur du kit", () => {
    render(
      <>
        <Button variant="primary" size="lg" block icon="plus">Ajouter</Button>
        <Button variant="on-accent" iconEnd="arrow">Commencer</Button>
        <Button disabled>Off</Button>
      </>,
    );
    const add = screen.getByRole("button", { name: "Ajouter" });
    expect(add).toHaveClass("btn-primary", "ui-btn", "ui-btn--lg", "ui-btn--block");
    expect(add).toHaveAttribute("type", "button");
    expect(screen.getByRole("button", { name: "Commencer" })).toHaveClass("ui-btn--on-accent");
    expect(screen.getByRole("button", { name: "Off" })).toHaveClass("btn-secondary");
    expect(screen.getByRole("button", { name: "Off" })).toBeDisabled();
  });

  it("une icône seule a toujours un nom, et un état basculé", () => {
    const onClick = vi.fn();
    render(<IconButton icon="eye" label="Masquer les montants" pressed onClick={onClick} />);
    const b = screen.getByRole("button", { name: "Masquer les montants" });
    expect(b).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(b);
    expect(onClick).toHaveBeenCalled();
  });
});

describe("DataTable", () => {
  type Row = { id: string; label: string; value: number };
  const rows: Row[] = [{ id: "a", label: "Livret A", value: 20654.8 }, { id: "b", label: "LEP", value: 10300 }];
  const columns: Column<Row>[] = [
    { key: "name", header: "Compte", render: (r) => <Cell2 strong main={r.label} sub="Livret" />, total: "Total", width: "60%" },
    { key: "value", header: "Solde", numeric: true, render: (r) => <Money value={r.value} decimals={2} />, total: <Money value={30954.8} decimals={2} />, hideBelow: "sm" },
  ];

  it("chiffres à droite en mono, ligne de total, colonnes masquables", () => {
    const { container } = render(<DataTable columns={columns} rows={rows} rowKey={(r) => r.id} showTotal caption="Comptes" />);
    expect(screen.getByRole("table", { name: "Comptes" })).toHaveClass("ui-table--fixed");
    const header = screen.getByRole("columnheader", { name: "Solde" });
    expect(header).toHaveClass("ui-td-num", "ui-td-right", "ui-hide-sm");
    expect(container.querySelector("tfoot .ui-tr-total")?.textContent?.replace(/[  ]/g, " ")).toBe("Total30 954,80€");
    expect(container.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(container.querySelector("tbody tr")).not.toHaveAttribute("tabindex");
  });

  it("ligne cliquable : souris, Entrée, nom accessible, sélection", () => {
    const onRowClick = vi.fn();
    render(
      <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} onRowClick={onRowClick} rowLabel={(r) => `Ouvrir ${r.label}`} selectedKey="b" />,
    );
    const row = screen.getByRole("row", { name: "Ouvrir Livret A" });
    expect(row).toHaveAttribute("tabindex", "0");
    fireEvent.click(row);
    fireEvent.keyDown(row, { key: "Enter" });
    expect(onRowClick).toHaveBeenCalledTimes(2);
    expect(onRowClick).toHaveBeenCalledWith(rows[0]);
    expect(screen.getByRole("row", { name: "Ouvrir LEP" })).toHaveAttribute("aria-current", "true");
  });

  it("vide : message", () => {
    render(<DataTable columns={columns} rows={[]} rowKey={(r) => r.id} empty="Aucun compte" />);
    expect(screen.getByText("Aucun compte")).toHaveClass("ui-table-empty");
  });
});

describe("InsightItem, InsightList", () => {
  const items: Insight[] = [
    { id: "a", tone: "warn", icon: "alert", title: ["LEP de Sam : plafond atteint"], body: [{ money: 10300 }, " pour un plafond de ", { money: 10000 }, "."], href: "/patrimoine/sam%3Alep" },
    { id: "b", tone: "ok", icon: "check", title: ["PEA : 5 ans atteints"], body: ["Depuis le 1er oct. 2026."], href: "/patrimoine/pea" },
  ];

  it("liens du routeur, tuile au ton de l'élément, montants via <Money>", () => {
    const { container } = render(
      <PrivacyProvider>
        <MemoryRouter>
          <InsightList items={items} />
        </MemoryRouter>
      </PrivacyProvider>,
    );
    const link = screen.getByRole("link", { name: /LEP de Sam/ });
    expect(link).toHaveAttribute("href", "/patrimoine/sam%3Alep");
    expect(container.querySelector(".ui-insight-ic--warn")).not.toBeNull();
    // « ok » (échéance atteinte) est violet, jamais vert
    expect(container.querySelector(".ui-insight-ic--ok")).not.toBeNull();
    expect(container.querySelectorAll(".ui-rich-num")).toHaveLength(2);
  });

  it("confidentialité : les montants des alertes se masquent", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    render(
      <PrivacyProvider>
        <MemoryRouter>
          <InsightList items={items.slice(0, 1)} />
        </MemoryRouter>
      </PrivacyProvider>,
    );
    expect(screen.getByRole("link").textContent).not.toMatch(/\d/);
  });

  it("hors routeur : lien natif ; sans lien : action affichée ; liste vide", () => {
    const { rerender } = render(<InsightItem tone="info" icon="clock" title="AV : 8 ans dans 6 mois" href="/fiscalite" />);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/fiscalite");
    rerender(<InsightItem tone="warn" icon="info" title="PEE" body="Date manquante" action={<button>Renseigner</button>} />);
    expect(screen.getByRole("button", { name: "Renseigner" })).toBeInTheDocument();
    rerender(<InsightList items={[]} empty="Rien à surveiller" />);
    expect(screen.getByText("Rien à surveiller")).toBeInTheDocument();
  });
});

describe("Sheet — dialogue, focus piégé, Échap, restitution", () => {
  function Harness({ onClose }: { onClose?: () => void }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Ouvrir</button>
        <Sheet
          open={open}
          onClose={() => {
            setOpen(false);
            onClose?.();
          }}
          title="Afficher le patrimoine de"
          description="Foyer, Camille ou Sam"
          footer={<button>Suivant</button>}
        >
          <input aria-label="Montant" />
        </Sheet>
      </>
    );
  }

  it("s'ouvre en dialogue modal nommé, focus sur le premier champ", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Ouvrir" }));
    const dlg = screen.getByRole("dialog", { name: "Afficher le patrimoine de" });
    expect(dlg).toHaveAttribute("aria-modal", "true");
    expect(dlg).toHaveAccessibleDescription("Foyer, Camille ou Sam");
    expect(screen.getByLabelText("Montant")).toHaveFocus();
    expect(document.body.style.overflow).toBe("hidden");
  });

  // iOS (WebKit) n'ouvre pas la liste d'un <select> focalisé par programme :
  // au premier tap rien ne se passait (zones d'un actif sur l'iPhone).
  it("au doigt, une liste déroulante en tête ne prend pas le focus : le panneau le prend", () => {
    const original = window.matchMedia;
    const stub = (coarse: boolean) => {
      window.matchMedia = ((query: string) => ({
        matches: coarse && query === "(pointer: coarse)", media: query, onchange: null,
        addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
        dispatchEvent: () => false,
      })) as typeof window.matchMedia;
    };
    const ZoneSheet = () => (
      <Sheet open onClose={() => {}} title="Zones">
        <select aria-label="Zone"><option>Europe</option></select>
      </Sheet>
    );
    try {
      stub(true);
      const { unmount } = render(<ZoneSheet />);
      expect(screen.getByLabelText("Zone")).not.toHaveFocus();
      expect(screen.getByRole("dialog", { name: "Zones" })).toHaveFocus();
      unmount();
      stub(false);
      render(<ZoneSheet />);
      expect(screen.getByLabelText("Zone")).toHaveFocus();
    } finally {
      window.matchMedia = original;
    }
  });

  it("Tab boucle dans le panneau", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Ouvrir" }));
    screen.getByRole("button", { name: "Suivant" }).focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(screen.getByRole("button", { name: "Fermer" })).toHaveFocus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(screen.getByRole("button", { name: "Suivant" })).toHaveFocus();
  });

  it("Échap ferme et rend le focus au déclencheur ; le voile ferme aussi", () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const trigger = screen.getByRole("button", { name: "Ouvrir" });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();
    expect(document.body.style.overflow).toBe("");
    fireEvent.click(trigger);
    fireEvent.click(screen.getByTestId("sheet-scrim"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  // iOS : le premier champ est focalisé pendant que la feuille monte, encore
  // sous l'écran. iOS fait alors glisser la vue (offsetTop) : le clavier ne
  // masque plus rien en bas de la page, mais seule la hauteur visible compte.
  // La feuille d'abonnement, haute, débordait au-dessus de la partie visible.
  it("clavier, vue glissée par iOS : la feuille reçoit la hauteur visible", () => {
    const original = window.visualViewport;
    const height = window.innerHeight;
    const vv = Object.assign(new EventTarget(), { height: 460, width: 390, offsetTop: 384, offsetLeft: 0, scale: 1 });
    Object.defineProperty(window, "visualViewport", { value: vv, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 844, configurable: true });
    try {
      render(<Sheet open onClose={() => {}} title="Abonnement"><input aria-label="Nom" /></Sheet>);
      const panel = screen.getByRole("dialog", { name: "Abonnement" });
      expect(panel.style.getPropertyValue("--sheet-kb")).toBe("0px");
      expect(panel.style.getPropertyValue("--sheet-vh")).toBe("460px");
      vv.height = 844;
      vv.offsetTop = 0;
      act(() => {
        vv.dispatchEvent(new Event("resize"));
      });
      expect(panel.style.getPropertyValue("--sheet-vh")).toBe("844px");
    } finally {
      Object.defineProperty(window, "visualViewport", { value: original, configurable: true });
      Object.defineProperty(window, "innerHeight", { value: height, configurable: true });
    }
  });

  it("fermé : rien dans le DOM", () => {
    render(<Sheet open={false} onClose={() => {}} title="x">contenu</Sheet>);
    expect(screen.queryByText("contenu")).toBeNull();
  });
});

describe("PageHeader", () => {
  it("un h1, le fil d'Ariane des pages parentes (le titre dit la page courante), les actions", () => {
    render(
      <MemoryRouter>
        <PageHeader
          crumbs={[{ label: "Patrimoine", href: "/patrimoine" }, { label: "Bourse", href: "/patrimoine?groupe=bourse" }]}
          title="PEA Bourse Direct"
          chips={<span>Camille</span>}
          actions={<button>Mettre à jour</button>}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "PEA Bourse Direct" })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Fil d'Ariane" });
    expect([...nav.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Patrimoine", "/patrimoine"],
      ["Bourse", "/patrimoine?groupe=bourse"],
    ]);
    // Le titre n'est pas répété dans le fil.
    expect(nav.textContent).not.toContain("PEA Bourse Direct");
    // Au téléphone (CSS), seul le parent direct reste, précédé de « ‹ ».
    expect(nav.querySelector(".ui-crumbs-back")).not.toBeNull();
    expect(nav.querySelector(".ui-crumbs-parent")?.textContent).toBe("Bourse");
    expect(screen.getByRole("button", { name: "Mettre à jour" })).toBeInTheDocument();
  });

  it("micro-label de contexte sans fil d'Ariane", () => {
    render(<PageHeader eyebrow="Mardi 11 novembre 2026" title="Bonjour Camille & Sam" />);
    expect(screen.getByText("Mardi 11 novembre 2026")).toHaveClass("label-micro");
    expect(screen.queryByRole("navigation")).toBeNull();
  });
});

describe("InfoTip — une définition derrière une icône, au survol comme au toucher", () => {
  const DEF = "Versements moins retraits, depuis l'ouverture.";

  it("un bouton nommé, le texte en title (survol) et rien d'affiché d'emblée", () => {
    render(<InfoTip label="Versé net" text={DEF} />);
    const btn = screen.getByRole("button", { name: "Versé net : définition" });
    expect(btn).toHaveAttribute("title", DEF);
    expect(btn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("un toucher l'ouvre (bulle liée au bouton), un second la ferme", () => {
    render(<InfoTip label="Versé net" text={DEF} />);
    const btn = screen.getByRole("button", { name: "Versé net : définition" });
    fireEvent.click(btn);
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent(DEF);
    expect(btn).toHaveAttribute("aria-expanded", "true");
    expect(btn).toHaveAttribute("aria-describedby", tip.id);
    fireEvent.click(btn);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("Échap ou un toucher ailleurs la ferme ; le clic ne remonte pas au parent", () => {
    const parent = vi.fn();
    render(
      <div onClick={parent}>
        <InfoTip label="Versé net" text={DEF} />
        <span>ailleurs</span>
      </div>,
    );
    const btn = screen.getByRole("button", { name: "Versé net : définition" });
    fireEvent.click(btn);
    expect(parent).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.click(btn);
    fireEvent.pointerDown(screen.getByText("ailleurs"));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  // Taille « Grand » : la bulle, portée dans <body>, est zoomée comme la page.
  // L'icône se mesure en px d'écran (getBoundingClientRect) : sans conversion,
  // la bulle se posait 10 % trop loin, à droite et en bas.
  it("sous un zoom d'interface, la bulle reste sous son icône", () => {
    applyScale("grand");
    try {
      render(<InfoTip label="Versé net" text={DEF} />);
      const btn = screen.getByRole("button", { name: "Versé net : définition" });
      vi.spyOn(btn, "getBoundingClientRect").mockReturnValue(
        { left: 200, top: 300, width: 22, height: 22, right: 222, bottom: 322, x: 200, y: 300, toJSON: () => ({}) } as DOMRect,
      );
      fireEvent.click(btn);
      const tip = screen.getByRole("tooltip");
      // Centre de l'icône 211 px d'écran, bas 322 + 6 de marge : en px CSS
      // d'un élément zoomé à 1,1, 211 / 1,1 et 328 / 1,1 (bulle de largeur 0 sous jsdom).
      expect(parseFloat(tip.style.left)).toBeCloseTo(211 / 1.1, 1);
      expect(parseFloat(tip.style.top)).toBeCloseTo(328 / 1.1, 1);
    } finally {
      applyScale("normal");
    }
  });
});
