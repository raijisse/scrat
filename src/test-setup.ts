import "@testing-library/jest-dom/vitest";

// framer-motion useReducedMotion lit matchMedia, absent sous jsdom.
if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;
}

// Recharts : jsdom n'a pas de layout, ResponsiveContainer mesure donc -1×-1 et
// warn à chaque rendu. Bruit propre à l'environnement de test → filtré, le reste passe.
const warn = console.warn.bind(console);
console.warn = (...args: unknown[]) => {
  if (typeof args[0] === "string" && args[0].startsWith("The width(-1) and height(-1) of chart")) return;
  warn(...args);
};
