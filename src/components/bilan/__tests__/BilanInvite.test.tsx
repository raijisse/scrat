import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const appData = { everLoaded: true, history: [{ date: "2025-01-03", total: 1000 }, { date: "2026-11-11", total: 2000 }] };
vi.mock("../../../AppDataContext", () => ({ useAppData: () => appData }));

import { BilanInvite } from "../BilanInvite";

const at = (iso: string) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${iso}T10:00:00`));
};

afterEach(() => {
  vi.useRealTimers();
});

describe("BilanInvite — l'entrée du bilan dans le point", () => {
  it("en janvier : « Bilan » de l'année écoulée, vers sa page", () => {
    at("2027-01-06");
    render(<MemoryRouter><BilanInvite /></MemoryRouter>);
    const link = screen.getByRole("link", { name: /Bilan 2026/ });
    expect(link).toHaveAttribute("href", "/bilan/2026");
  });

  it("hors janvier : rien", () => {
    at("2026-11-25");
    const { container } = render(<MemoryRouter><BilanInvite /></MemoryRouter>);
    expect(container).toBeEmptyDOMElement();
  });
});
