import { describe, expect, it } from "vitest";
import type { Account, CeilingStatus, Project } from "../../types";
import { buildInsights, type Insight } from "../alerts";
import type { ProjectLine, ProjectsView } from "../projects";
import { richToText } from "../richText";

const eur = (v: number) => `${Math.round(v).toLocaleString("fr-FR").replace(/\s/g, " ")} €`;
const text = (i: Insight) => `${richToText(i.title, eur)} | ${richToText(i.body, eur)}`.replace(/[  ]/g, " ");

const acc = (id: string, label: string, envelope_type: Account["envelope_type"]): Account => ({
  id, label, initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type,
});
const proj = { per_account: [], total_current: 0, total_target: 0, estimated_target_date: null };
function data(accounts: Account[]): Parameters<typeof buildInsights>[0] {
  return {
    accounts, entries: [], positions: [], envelope_summaries: [], maturities: [], ceiling_status: [] as CeilingStatus[],
    tax_savings: [], households: [], projection: proj, portfolios: {},
  };
}
const split = (livrets: number, byAccount: Record<string, number> = {}) => ({ accounts: {}, shortfall: { livrets, byAccount } });
const project: Project = {
  id: "montre", label: "Montre", amount: 5000, month: "2026-12", shared: false, keeps_value: true, status: "active", done_at: null, modified_at: "",
};
const line = (o: Partial<ProjectLine> = {}): ProjectLine => ({
  key: "camille:montre", profileId: "camille", project, saved: 5000, byPerson: { camille: 5000 }, monthly: 0, needed: null,
  arrival: "2026-12", late: false, due: false, pinned: false, ...o,
});
const view = (people: ProjectsView["people"], projects: ProjectLine[] = []): ProjectsView => ({ projects, people });
const profiles = [{ id: "camille", name: "Camille" }, { id: "sam", name: "Sam" }];
const TODAY = "2026-12-03";

describe("« À surveiller » : projets", () => {
  it("a 2 000 € livrets shortfall gives a warn insight, seen while the shortfall lasts", () => {
    const out = buildInsights(data([acc("livret-a", "Livret A", "livret_a")]), {
      today: TODAY, profileId: "camille", projects: view({ camille: split(2000), sam: split(500) }),
    });
    const short = out.filter((i) => i.id.startsWith("projects-short:"));
    expect(short).toHaveLength(1);
    expect(short[0]).toMatchObject({ id: "projects-short:camille:livrets", tone: "warn", icon: "alert", href: "/objectifs" });
    // Tri du 03/12/2026 : touchée, elle disparaît jusqu'à ce que le montant qui manque change.
    expect(short[0].seenKey).toBe("projects-short:camille:livrets");
    expect(short[0].title).toEqual(["Livrets : il manque ", { money: 2000 }]);
    expect(short[0].body).toEqual(["Réserve et projets"]);
  });

  it("an account shortfall names the account, and the owner in a foyer", () => {
    const accounts = [acc("camille:pea", "PEA", "pea"), acc("sam:livret-a", "Livret A", "livret_a")];
    const out = buildInsights(data(accounts), {
      today: TODAY, profileId: "camille", profiles, projects: view({ camille: split(0, { pea: 300 }), sam: split(1500) }),
    });
    expect(out.filter((i) => i.id.startsWith("projects-short:")).map(text)).toEqual([
      "PEA de Camille : il manque 300 € | Projets",
      "Livrets de Sam : il manque 1 500 € | Réserve et projets",
    ]);
  });

  it("a 0.40 € shortfall gives nothing", () => {
    const out = buildInsights(data([]), { today: TODAY, profileId: "camille", projects: view({ camille: split(0.4, { pea: 0.4 }) }) });
    expect(out.filter((i) => i.id.startsWith("projects-short:"))).toEqual([]);
  });

  it("a due project gives the info insight", () => {
    const out = buildInsights(data([]), {
      today: TODAY, profileId: "camille", projects: view({ camille: split(0) }, [line({ due: true }), line({ key: "camille:x", due: false })]),
    });
    const due = out.filter((i) => i.id.startsWith("project-due:"));
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ id: "project-due:camille:montre", tone: "info", icon: "check", href: "/objectifs" });
    expect(due[0].title).toEqual(["Montre : c'est fait ?"]);
    expect(due[0].body).toEqual([{ money: 5000 }, " / ", { money: 5000 }]);
  });

  it("without projects, nothing about projects", () => {
    const out = buildInsights(data([acc("livret-a", "Livret A", "livret_a")]), { today: TODAY, profileId: "camille" });
    expect(out.filter((i) => i.id.includes("project"))).toEqual([]);
  });
});
