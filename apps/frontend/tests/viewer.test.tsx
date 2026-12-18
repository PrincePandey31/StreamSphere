import { render, screen, fireEvent } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Actions } from "../components/viewer";
vi.mock("../lib/api", () => ({ api: async () => [] }));
const user = {
  id: "viewer",
  email: "test@example.com",
  role: "VIEWER",
  status: "ACTIVE",
  displayName: "Test",
};
function show(ready: boolean) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Actions
        user={user}
        title={{ title: "Film", id: "1", assets: ready ? [{ durationMs: 1000 }] : [] }}
      />
    </QueryClientProvider>,
  );
}
it("keeps metadata previews separate from playable assets", () => {
  show(false);
  expect(screen.queryByText("Watch")).toBeNull();
});
it("explains missing browser registration", async () => {
  show(true);
  fireEvent.click(screen.getByText("Watch"));
  expect(await screen.findByText(/register this browser/)).toBeTruthy();
});
