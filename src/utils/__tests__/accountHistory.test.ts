import { describe, it, expect } from "vitest";
import { accountEntriesNewestFirst } from "../accountHistory";
import type { Entry } from "../../types";

const e = (id: string, account_id: string, date: string): Entry => ({
  id, account_id, date, contribution: 0, balance: 0,
});

describe("accountEntriesNewestFirst", () => {
  it("filters to the account and sorts by date descending", () => {
    const entries = [
      e("1", "pea", "2026-01-10"),
      e("2", "livret-a", "2026-03-01"),
      e("3", "pea", "2026-05-30"),
      e("4", "pea", "2026-02-15"),
    ];
    const out = accountEntriesNewestFirst(entries, "pea");
    expect(out.map((x) => x.id)).toEqual(["3", "4", "1"]);
  });

  it("does not mutate the input array", () => {
    const entries = [e("1", "pea", "2026-01-10"), e("2", "pea", "2026-05-30")];
    const copy = [...entries];
    accountEntriesNewestFirst(entries, "pea");
    expect(entries).toEqual(copy);
  });

  it("returns empty for an unknown account", () => {
    expect(accountEntriesNewestFirst([e("1", "pea", "2026-01-10")], "per")).toEqual([]);
  });
});
