import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { NetWorthAreaChart } from "../NetWorthAreaChart";

describe("NetWorthAreaChart", () => {
  it("renders without crashing on a single point", () => {
    const { container } = render(<NetWorthAreaChart data={[{ label: "Jan", value: 1000 }]} currency="EUR" />);
    expect(container).toBeTruthy();
  });
  it("renders without crashing on empty data", () => {
    const { container } = render(<NetWorthAreaChart data={[]} currency="EUR" />);
    expect(container).toBeTruthy();
  });
});
