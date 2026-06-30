import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MonthlyReviewNudge } from "../MonthlyReviewNudge";

const navigateMock = vi.fn();
vi.mock("react-router-dom", () => ({ useNavigate: () => navigateMock }));

let mockData: { accounts: unknown[]; entries: unknown[]; allPositions: unknown[] };
vi.mock("../../AppDataContext", () => ({ useAppData: () => mockData }));

let readOnly = false;
vi.mock("../../utils/offline", () => ({ useReadOnly: () => readOnly }));

function isoToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

beforeEach(() => {
  navigateMock.mockReset();
  localStorage.clear();
  readOnly = false;
  // par défaut : une entry très ancienne → stale
  mockData = { accounts: [{ id: "la" }], entries: [{ account_id: "la", date: "2000-01-01" }], allPositions: [] };
});

describe("MonthlyReviewNudge", () => {
  it("renders when stale and navigates to /point on CTA", () => {
    render(<MonthlyReviewNudge />);
    expect(screen.getByText(/pas fait le point/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /faire le point/i }));
    expect(navigateMock).toHaveBeenCalledWith("/point");
  });

  it("renders nothing when the latest entry is recent", () => {
    mockData = { accounts: [{ id: "la" }], entries: [{ account_id: "la", date: isoToday() }], allPositions: [] };
    const { container } = render(<MonthlyReviewNudge />);
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing in read-only mode", () => {
    readOnly = true;
    const { container } = render(<MonthlyReviewNudge />);
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when snoozed today", () => {
    localStorage.setItem("scrat-review-snooze", isoToday());
    const { container } = render(<MonthlyReviewNudge />);
    expect(container.firstChild).toBeNull();
  });

  it("snoozes on 'Plus tard'", () => {
    render(<MonthlyReviewNudge />);
    fireEvent.click(screen.getByRole("button", { name: /plus tard/i }));
    expect(localStorage.getItem("scrat-review-snooze")).toBe(isoToday());
    expect(screen.queryByText(/pas fait le point/i)).toBeNull();
  });
});
