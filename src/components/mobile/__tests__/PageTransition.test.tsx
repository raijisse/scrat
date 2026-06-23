import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { PageTransition } from "../PageTransition";

describe("PageTransition", () => {
  it("rend le contenu de la route (Outlet) à travers la transition", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route element={<PageTransition />}>
            <Route index element={<div>PAGE_X</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText("PAGE_X")).toBeInTheDocument();
  });
});
