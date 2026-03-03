/** Map account colors to CSS custom properties that adapt per theme */
const COLOR_VAR_MAP: Record<string, string> = {
  "#00ff9f": "var(--c-00ff9f)",
  "#00d4ff": "var(--c-00d4ff)",
  "#ffb300": "var(--c-ffb300)",
  "#b388ff": "var(--c-b388ff)",
};

export function themeColor(color: string): string {
  return COLOR_VAR_MAP[color.toLowerCase()] ?? color;
}

export function formatCurrency(n: number, currency: string = "EUR"): string {
  const locale = currency === "USD" ? "en-US" : currency === "GBP" ? "en-GB" : currency === "JPY" ? "ja-JP" : "fr-FR";
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(n);
}
