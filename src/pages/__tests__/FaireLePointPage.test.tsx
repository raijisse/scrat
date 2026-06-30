import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { FaireLePointPage } from "../FaireLePointPage";

const navigateMock = vi.fn();
vi.mock("react-router-dom", () => ({ useNavigate: () => navigateMock }));

let readOnly = false;
vi.mock("../../utils/offline", () => ({ useReadOnly: () => readOnly }));
vi.mock("../../utils/money", () => ({ useMoney: () => (n: number) => `${n} €` }));

// Stub CashEditor : on teste l'orchestration de la page, pas l'éditeur (couvert en Task 2).
vi.mock("../../components/CashEditor", () => ({
  CashEditor: (props: { initialCorrectBalance?: number }) => (
    <div data-testid="cash-editor" data-prefill={String(props.initialCorrectBalance)} />
  ),
}));

let mockData: {
  accounts: { id: string; label: string; envelope_type: string; initial_balance: number }[];
  entries: { account_id: string; date: string; balance: number }[];
  allPositions: { account_id: string }[];
  currency: string;
  reload: () => void;
  projection?: any;
};
vi.mock("../../AppDataContext", () => ({ useAppData: () => mockData }));

beforeEach(() => {
  navigateMock.mockReset();
  readOnly = false;
  mockData = {
    accounts: [
      { id: "livretA", label: "Livret A", envelope_type: "livret_a", initial_balance: 0 },
      { id: "pea", label: "PEA", envelope_type: "pea", initial_balance: 0 },
    ],
    entries: [
      { account_id: "livretA", date: "2026-01-01", balance: 9200 },
      { account_id: "pea", date: "2026-06-01", balance: 300 },
    ],
    allPositions: [{ account_id: "pea" }],
    currency: "EUR",
    reload: vi.fn(),
    projection: {
      per_account: [
        { account_id: "livretA", current_balance: 9200 },
        { account_id: "pea", current_balance: 50300 },
      ],
    },
  };
});

describe("FaireLePointPage", () => {
  it("lists manual accounts first, then live accounts", () => {
    const { container } = render(<FaireLePointPage />);
    const labels = Array.from(container.querySelectorAll(".point-row-label")).map((n) => n.textContent);
    expect(labels).toEqual(["Livret A", "PEA"]);
  });

  it("tags a live-positions account and links to its detail", () => {
    render(<FaireLePointPage />);
    expect(screen.getByText(/auto/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /ouvrir le détail/i }));
    expect(navigateMock).toHaveBeenCalledWith("/comptes/pea");
  });

  it("opens a prefilled CashEditor for a manual account", () => {
    render(<FaireLePointPage />);
    fireEvent.click(screen.getByRole("button", { name: /mettre à jour/i }));
    const editor = screen.getByTestId("cash-editor");
    expect(editor.getAttribute("data-prefill")).toBe("9200");
  });

  it("disables the update action in read-only mode", () => {
    readOnly = true;
    render(<FaireLePointPage />);
    expect((screen.getByRole("button", { name: /mettre à jour/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the projection total for a live-positions account, not just cash", () => {
    const { container } = render(<FaireLePointPage />);
    const values = Array.from(container.querySelectorAll(".point-row-value")).map((n) => n.textContent);
    // PEA cash entry balance is 300; its projection current_balance is 50300 → must show the total.
    expect(values).toContain("50300 €");
    expect(values).not.toContain("300 €");
  });
});
