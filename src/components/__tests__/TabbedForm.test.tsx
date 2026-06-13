import { it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { TabbedForm } from "../TabbedForm";

vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn() }));
vi.mock("../../AppDataContext", () => ({ useAppData: () => ({ entries: [] }) }));

it("no longer shows a Portefeuille tab", () => {
  render(<TabbedForm accounts={[]} properties={[]} currency="EUR" onDataChanged={vi.fn()} />);
  expect(screen.queryByText("Portefeuille")).toBeNull();
  expect(screen.getByText("Épargne")).toBeTruthy();
});
