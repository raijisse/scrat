/**
 * Mosaïque (treemap « squarified », Bruls, Huizing et van Wijk, 2000) : des
 * rectangles d'aire proportionnelle à la valeur, aussi proches du carré que
 * possible, rangés par valeur décroissante. Pur, sans DOM.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Tile extends Rect {
  id: string;
}

/** Pire rapport d'aspect d'une rangée posée le long d'un côté `side`. */
function worst(row: number[], side: number): number {
  const sum = row.reduce((s, v) => s + v, 0);
  const max = Math.max(...row);
  const min = Math.min(...row);
  return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
}

export function squarify(items: { id: string; value: number }[], rect: Rect): Tile[] {
  const kept = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
  const total = kept.reduce((s, i) => s + i.value, 0);
  if (!kept.length || rect.w <= 0 || rect.h <= 0) return [];
  // Valeurs converties en aires.
  const scale = (rect.w * rect.h) / total;
  const queue = kept.map((i) => ({ id: i.id, a: i.value * scale }));
  const out: Tile[] = [];
  let { x, y, w, h } = rect;

  while (queue.length) {
    const side = Math.min(w, h);
    const row = [queue.shift()!];
    while (queue.length && worst([...row, queue[0]].map((r) => r.a), side) <= worst(row.map((r) => r.a), side)) {
      row.push(queue.shift()!);
    }
    const sum = row.reduce((s, r) => s + r.a, 0);
    if (w >= h) {
      // Colonne à gauche, de la hauteur du cadre restant.
      const cw = sum / h;
      let cy = y;
      for (const r of row) {
        const th = r.a / cw;
        out.push({ id: r.id, x, y: cy, w: cw, h: th });
        cy += th;
      }
      x += cw;
      w -= cw;
    } else {
      // Rangée en haut, de la largeur du cadre restant.
      const rh = sum / w;
      let cx = x;
      for (const r of row) {
        const tw = r.a / rh;
        out.push({ id: r.id, x: cx, y, w: tw, h: rh });
        cx += tw;
      }
      y += rh;
      h -= rh;
    }
  }
  return out;
}
