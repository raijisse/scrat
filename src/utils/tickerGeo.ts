export type Zone =
  | "Amérique du Nord"
  | "Amérique latine"
  | "Europe"
  | "Chine"
  | "Japon"
  | "Reste de l'Asie"
  | "Reste du monde"
  | "Non classé";

export interface ZoneWeight {
  zone: Zone;
  weight: number; // 0..1, weights for a ticker sum to 1
}

// Display order = donut slice order. "Non classé" last.
export const ZONE_ORDER: Zone[] = [
  "Amérique du Nord",
  "Europe",
  "Chine",
  "Japon",
  "Reste de l'Asie",
  "Amérique latine",
  "Reste du monde",
  "Non classé",
];

// Hand-maintained defaults. Weights are approximate and user-editable.
export const DEFAULT_TICKER_GEO: Record<string, ZoneWeight[]> = {
  "ESE.PA": [{ zone: "Amérique du Nord", weight: 1 }],
  "EUEAA.XC": [{ zone: "Europe", weight: 1 }],
  "SEL.PA": [{ zone: "Europe", weight: 1 }],
  "DG.PA": [{ zone: "Europe", weight: 1 }],
  "SAN.PA": [{ zone: "Europe", weight: 1 }],
  "BNP.PA": [{ zone: "Europe", weight: 1 }],
  "WPEA.PA": [
    { zone: "Amérique du Nord", weight: 0.7 },
    { zone: "Europe", weight: 0.18 },
    { zone: "Japon", weight: 0.06 },
    { zone: "Reste de l'Asie", weight: 0.06 },
  ],
  "PAEEM.PA": [
    { zone: "Chine", weight: 0.26 },
    { zone: "Reste de l'Asie", weight: 0.55 },
    { zone: "Amérique latine", weight: 0.08 },
    { zone: "Reste du monde", weight: 0.11 },
  ],
};

// ISO 3166-1 alpha-3 codes per zone, for map fill. Representative, extendable.
export const ZONE_TO_COUNTRIES: Record<Zone, string[]> = {
  "Amérique du Nord": ["USA", "CAN"],
  "Amérique latine": ["BRA", "MEX", "ARG", "CHL", "COL", "PER"],
  Europe: ["FRA", "DEU", "GBR", "CHE", "NLD", "ESP", "ITA", "SWE", "DNK", "BEL", "FIN", "NOR", "IRL", "PRT", "AUT"],
  Chine: ["CHN", "HKG"],
  Japon: ["JPN"],
  "Reste de l'Asie": ["IND", "TWN", "KOR", "IDN", "MYS", "THA", "PHL", "SGP", "AUS", "NZL"],
  "Reste du monde": ["ZAF", "SAU", "ARE", "TUR", "QAT"],
  "Non classé": [],
};

/** Override if present, else default table, else Non classé. */
export function resolveZones(ticker: string, overrides: Record<string, ZoneWeight[]>): ZoneWeight[] {
  if (overrides[ticker]?.length) return overrides[ticker];
  if (DEFAULT_TICKER_GEO[ticker]?.length) return DEFAULT_TICKER_GEO[ticker];
  return [{ zone: "Non classé", weight: 1 }];
}
