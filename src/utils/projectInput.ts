import type { Project, ProjectFields } from "../types";
import { invoke } from "../invoke-adapter";
import { localId, type WriteTarget } from "./operations";

/**
 * Saisie des projets : une phrase (« Mariage 30 000 sept 2028 commun »), et
 * les écritures, une requête par geste.
 */

export interface ParsedProject {
  label?: string;
  amount?: number;
  month?: number;
  year?: number;
  shared?: boolean;
}

const MONTHS: [RegExp, number][] = [
  [/^janv?/, 1], [/^f[ée]v/, 2], [/^mars?/, 3], [/^avr/, 4], [/^mai/, 5], [/^juin/, 6],
  [/^juil/, 7], [/^ao[uû]/, 8], [/^sept?/, 9], [/^oct/, 10], [/^nov/, 11], [/^d[ée]c/, 12],
];
const MONTH_WORD = "janv(?:ier)?|f[ée]vr?(?:ier)?|mars|avr(?:il)?|mai|juin|juil(?:let)?|ao[uû]t?|sept?(?:embre)?|oct(?:obre)?|nov(?:embre)?|d[ée]c(?:embre)?";
const YEAR = "20\\d{2}";

/** « Voiture 15k en 09/2027 », « Apport maison 100 000 € en mars 2028 à deux » :
 *  seul ce qui est reconnu est rendu ; le reste du texte est le nom. */
export function parseProjectSentence(text: string): ParsedProject {
  let rest = ` ${text} `;
  const out: ParsedProject = {};
  const cut = (m: RegExpExecArray) => {
    rest = rest.replace(m[0], " ");
  };

  // La date d'abord (une année ressemble à un montant) : « sept 2028 », « 09/2028 », « 2028-09 », « 2028 ».
  const named = new RegExp(`(?:\\b(?:en|pour)\\s+)?\\b(${MONTH_WORD})\\.?\\s+(${YEAR})\\b`, "i").exec(rest);
  const slash = new RegExp(`(?:\\b(?:en|pour)\\s+)?\\b(\\d{1,2})\\s*\\/\\s*(${YEAR})\\b`, "i").exec(rest);
  const iso = new RegExp(`(?:\\b(?:en|pour)\\s+)?\\b(${YEAR})-(\\d{2})\\b`, "i").exec(rest);
  if (named) {
    out.month = MONTHS.find(([re]) => re.test(named[1].toLowerCase()))?.[1];
    out.year = +named[2];
    cut(named);
  } else if (slash && +slash[1] >= 1 && +slash[1] <= 12) {
    out.month = +slash[1];
    out.year = +slash[2];
    cut(slash);
  } else if (iso && +iso[2] >= 1 && +iso[2] <= 12) {
    out.month = +iso[2];
    out.year = +iso[1];
    cut(iso);
  } else {
    const year = new RegExp(`(?:\\b(?:en|pour)\\s+)\\b(${YEAR})\\b`, "i").exec(rest);
    if (year) {
      out.year = +year[1];
      cut(year);
    }
  }

  // « à » n'est pas une lettre pour \b : la limite est l'espace.
  const shared = /\b(?:commun|joint|ensemble)\b|(?<=\s)à deux(?=\s)/i;
  if (shared.test(rest)) {
    out.shared = true;
    rest = rest.replace(shared, " ");
  }

  // « 30 000 », « 100 000 € », « 15k », « 24 500,50 ».
  const amount = /(?:^|\s)(\d{1,3}(?:[\s  ]\d{3})+|\d+)(?:[.,](\d{1,2}))?\s*(k)?\s*(?:€|eur(?:os?)?\b)?(?=\s|$)/i.exec(rest);
  if (amount) {
    const whole = Number(amount[1].replace(/[\s  ]/g, ""));
    const value = whole + (amount[2] ? Number(`0.${amount[2]}`) : 0);
    out.amount = amount[3] ? value * 1000 : value;
    cut(amount);
  }

  const label = rest.replace(/\s+/g, " ").trim();
  if (label) out.label = label;
  const keys: (keyof ParsedProject)[] = ["label", "amount", "month", "year", "shared"];
  return Object.fromEntries(keys.filter((k) => out[k] !== undefined).map((k) => [k, out[k]])) as ParsedProject;
}

// ─── Gestes : une requête chacun ─────────────────────────────────────────────

const target = (o: WriteTarget) => (o.profileId ? { profileId: o.profileId } : {});

export function projectFieldsOf(p: Project): ProjectFields {
  return { label: p.label, amount: p.amount, month: p.month, shared: p.shared, keeps_value: p.keeps_value };
}

/** Crée le projet, ou le modifie (`id`, préfixé en foyer). */
export function saveProject(fields: ProjectFields, o: WriteTarget & { id?: string } = {}): Promise<Project> {
  return o.id
    ? invoke<Project>("update_project", { ...target(o), projectId: localId(o.id, o.profileId), project: fields })
    : invoke<Project>("add_project", { ...target(o), project: fields });
}

export function deleteProject(id: string, o: WriteTarget = {}): Promise<boolean> {
  return invoke<boolean>("delete_project", { ...target(o), projectId: localId(id, o.profileId) });
}

/** Réserve de précaution d'une personne ; rend le montant enregistré. */
export function saveReserve(amount: number, o: WriteTarget = {}): Promise<number> {
  return invoke<number>("set_project_reserve", { ...target(o), amount });
}
