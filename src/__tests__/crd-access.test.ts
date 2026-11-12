// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";

/**
 * Le CRD d'un bien ne se lit qu'à un endroit : src/utils/propertyEquity.ts.
 * Avec un prêt, le CRD d'un relevé est celui de l'échéancier ; un module qui
 * relirait `PropertyUpdate.crd` ou `PropertySummary.crd` lui-même (pente,
 * interpolation, dernier relevé) ignorerait les prêts entre deux relevés, ou
 * dans une projection. Cherche dans le code chaque `crd` lu sur l'un de ces
 * deux types (accès, destructuration), types résolus par le compilateur : un
 * champ de formulaire ou d'opération nommé `crd` n'est pas visé.
 */

const SRC = resolve(__dirname, "..");
/** La seule lecture permise, et la démo, qui tient le rôle du serveur (elle écrit les relevés). */
const ALLOWED = ["utils/propertyEquity.ts", "demo/demoInvoke.ts"];
const GUARDED = new Set(["PropertyUpdate", "PropertySummary"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "__tests__" || name === "__harness__" || name === "node_modules") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

/** L'interface qui déclare la propriété lue, si c'est l'un des types gardés de src/types.ts. */
function guardedOwner(symbol: ts.Symbol | undefined): string | null {
  for (const decl of symbol?.declarations ?? []) {
    const owner = decl.parent;
    if (ts.isInterfaceDeclaration(owner) && GUARDED.has(owner.name.text) && owner.getSourceFile().fileName.endsWith("/src/types.ts")) {
      return owner.name.text;
    }
  }
  return null;
}

describe("CRD d'un bien : un seul point d'accès", () => {
  it("aucun module ne lit PropertyUpdate.crd ni PropertySummary.crd hors de utils/propertyEquity.ts", () => {
    const files = walk(SRC);
    expect(files.length).toBeGreaterThan(100);
    const program = ts.createProgram(files, {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      jsx: ts.JsxEmit.ReactJSX,
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      resolveJsonModule: true,
      allowImportingTsExtensions: true,
      types: [],
    });
    const checker = program.getTypeChecker();
    const found: string[] = [];
    let seen = 0;
    for (const file of files) {
      const rel = relative(SRC, file);
      const sf = program.getSourceFile(file)!;
      const report = (node: ts.Node, owner: string) => {
        seen++;
        if (ALLOWED.includes(rel)) return;
        const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        found.push(`${rel}:${line} lit ${owner}.crd`);
      };
      const visit = (node: ts.Node) => {
        if (ts.isPropertyAccessExpression(node) && node.name.text === "crd") {
          const owner = guardedOwner(checker.getSymbolAtLocation(node.name));
          if (owner) report(node, owner);
        } else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === "crd") {
          const owner = guardedOwner(checker.getSymbolAtLocation(node.argumentExpression));
          if (owner) report(node, owner);
        } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
          const key = node.propertyName ?? node.name;
          if (ts.isIdentifier(key) && key.text === "crd") {
            const prop = checker.getTypeAtLocation(node.parent).getProperty("crd");
            const owner = guardedOwner(prop);
            if (owner) report(node, owner);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    // Garde-fou du test lui-même : les lectures permises sont bien vues.
    expect(seen).toBeGreaterThan(0);
    expect(found, "Lire le CRD par utils/propertyEquity.ts (crdAt, currentOf, propertyCurve, statementCrd…)").toEqual([]);
  }, 60_000);

  it("le fichier autorisé existe toujours", () => {
    for (const f of ALLOWED) expect(readFileSync(join(SRC, f), "utf8").length).toBeGreaterThan(0);
  });
});
