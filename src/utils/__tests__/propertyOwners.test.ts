import { describe, expect, it } from "vitest";
import { ownerRows, ownersError, readOwners, removalLine, removedCopies, sharePct } from "../propertyOwners";

const names: Record<string, string> = { regis: "Régis", eva: "Eva", zoe: "Zoé" };
const nameOf = (id: string) => names[id] ?? id;
const members = ["regis", "eva"];
const copy = (profile_id: string, share: number, statements = 2, loans = 0) => ({ profile_id, property_id: `p-${profile_id}`, share, statements, loans });

describe("propriétaires d'un bien", () => {
  it("refuse comme le serveur, avec ses phrases", () => {
    const ok = [{ profile_id: "regis", share: 0.55 }, { profile_id: "eva", share: 0.45 }];
    expect(ownersError("Maison", 300000, ok, members, nameOf)).toBeNull();
    expect(ownersError("Maison", 300000, [{ profile_id: "regis", share: 0.3 }], members, nameOf)).toBeNull();
    expect(ownersError(" ", 1, ok, members, nameOf)).toBe("Donne un nom au bien.");
    expect(ownersError("Maison", 0, ok, members, nameOf)).toBe("Indique un prix d'achat positif.");
    expect(ownersError("Maison", 1, [], members, nameOf)).toBe("Indique au moins un propriétaire.");
    expect(ownersError("Maison", 1, [{ profile_id: "zoe", share: 1 }], members, nameOf)).toBe("Zoé n'est pas dans ton foyer.");
    expect(ownersError("Maison", 1, [{ profile_id: "regis", share: 1.2 }], members, nameOf)).toBe("Part de Régis : entre 0 et 100 %.");
    expect(ownersError("Maison", 1, [{ profile_id: "regis", share: 0.6 }, { profile_id: "eva", share: 0.45 }], members, nameOf))
      .toBe("Total des parts : 105 %, au plus 100 %.");
    expect(sharePct(1 / 3)).toBe("33,3 %");
  });

  it("préremplit la part de chaque copie et 100 % pour un nouveau bien", () => {
    expect(ownerRows(members, [], "regis").map((r) => r.pct)).toEqual(["100", ""]);
    expect(ownerRows(members, [copy("eva", 0.45), copy("regis", 0.55)]).map((r) => r.pct)).toEqual(["55", "45"]);
  });

  it("lit les parts saisies ; vide ou 0 = pas propriétaire ; une part inchangée repart exacte", () => {
    const rows = ownerRows(["regis", "eva", "zoe"], [copy("regis", 1 / 3), copy("eva", 0.45)]);
    rows[2].pct = "0";
    expect(readOwners(rows).owners).toEqual([{ profile_id: "regis", share: 1 / 3 }, { profile_id: "eva", share: 0.45 }]);
    rows[0].pct = "60";
    rows[1].pct = "40";
    const read = readOwners(rows);
    expect(read.owners).toEqual([{ profile_id: "regis", share: 0.6 }, { profile_id: "eva", share: 0.4 }]);
    expect(read.total).toBe(1);
    rows[1].pct = "";
    expect(readOwners(rows).owners).toEqual([{ profile_id: "regis", share: 0.6 }]);
    rows[1].pct = "abc";
    expect(readOwners(rows).bad).toBe("eva");
  });

  it("nomme ce qui part et chez qui avant de retirer un propriétaire", () => {
    const copies = [copy("regis", 0.55, 8, 1), copy("eva", 0.45, 8, 1)];
    const removed = removedCopies(copies, [{ profile_id: "regis", share: 1 }]);
    expect(removed.map((c) => c.profile_id)).toEqual(["eva"]);
    expect(removalLine(removed, nameOf)).toBe("Supprime le bien, ses relevés et ses prêts chez Eva.");
    expect(removalLine([copy("eva", 0.45, 3, 0)], nameOf)).toBe("Supprime le bien et ses relevés chez Eva.");
    expect(removalLine([copy("eva", 0.45, 0, 0)], nameOf)).toBe("Supprime le bien chez Eva.");
    expect(removalLine([], nameOf)).toBeNull();
  });

  it("« chez toi » pour le profil qui modifie", () => {
    expect(removalLine([copy("regis", 0.55, 0, 0)], nameOf, "regis")).toBe("Supprime le bien chez toi.");
    expect(removalLine([copy("regis", 0.55, 0, 0), copy("eva", 0.45, 0, 0)], nameOf, "eva")).toBe("Supprime le bien chez Régis & toi.");
  });

  it("lignes dans l'ordre des profils, quel que soit le demandeur", () => {
    expect(ownerRows(["eva", "regis"], [copy("eva", 0.45), copy("regis", 0.55)], undefined, ["regis", "eva"]).map((r) => r.profileId)).toEqual(["regis", "eva"]);
    expect(ownerRows(["eva", "zoe", "regis"], [], "eva", ["regis", "eva"]).map((r) => [r.profileId, r.pct])).toEqual([["regis", ""], ["eva", "100"], ["zoe", ""]]);
  });
});
