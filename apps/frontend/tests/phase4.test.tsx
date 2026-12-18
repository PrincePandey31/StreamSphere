import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, it, expect, vi } from "vitest";
import { Billing, ForYou, Analytics } from "../components/phase4";
const mock = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("../lib/api", () => ({ api: mock.api }));
const user = {
  id: "p4-user",
  email: "viewer@example.test",
  displayName: "Viewer",
  role: "VIEWER",
  status: "ACTIVE",
};
function wrap(node: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {node}
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  mock.api.mockReset();
});
it("shows the recommendation reason and preview status", async () => {
  mock.api.mockImplementation(async (path: string) =>
    path === "/recommendations"
      ? {
          active: true,
          strategy: "content-based",
          items: [
            {
              content: {
                id: "title-1",
                title: "Orbit story",
                description: "A science short",
                category: { name: "Science" },
                accessTier: "FREE",
                assets: [],
              },
              reason: "Matches your favorite categories",
            },
          ],
        }
      : [],
  );
  wrap(<ForYou user={user} />);
  expect(await screen.findByText("Orbit story")).toBeTruthy();
  expect(screen.getByText("Matches your favorite categories")).toBeTruthy();
  expect(screen.queryByText("Watch")).toBeNull();
});
it("requires explicit sandbox checkout and captures the visible success receipt", async () => {
  let orders: Record<string, unknown>[] = [];
  let captured = false;
  mock.api.mockImplementation(async (path: string, options?: RequestInit) => {
    if (path === "/plans") return [{ code: "BASIC", name: "Basic", pricePaise: 9900 }];
    if (path === "/notifications")
      return {
        transport: "LOCAL_EMAIL_CAPTURE",
        items: captured
          ? [
              {
                id: "mail",
                subject: "Sandbox subscription receipt",
                recipient: user.email,
                body: "No money charged",
                createdAt: "2026-12-18T00:00:00Z",
              },
            ]
          : [],
      };
    if (path === "/billing/orders" && options?.method === "POST") {
      orders = [
        {
          id: "order",
          planCode: "BASIC",
          amountPaise: 9900,
          status: "PENDING",
          createdAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 900000).toISOString(),
          subscriptionExpiresAt: null,
        },
      ];
      return orders[0];
    }
    if (path === "/billing/orders/order/simulate") {
      orders = [
        {
          ...orders[0],
          status: "SUCCEEDED",
          subscriptionExpiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
        },
      ];
      captured = true;
      return orders[0];
    }
    if (path === "/billing/orders") return { enabled: true, mode: "SANDBOX", orders };
    throw new Error("Unexpected request");
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  try {
    wrap(<Billing user={user} />);
    const create = await screen.findByRole("button", { name: "Create sandbox order" });
    await waitFor(() => expect(create).toBeEnabled());
    expect(screen.queryByText("Simulate success")).toBeNull();
    fireEvent.click(create);
    const success = await screen.findByRole("button", { name: "Simulate success" });
    await waitFor(() => expect(success).toBeEnabled());
    fireEvent.click(success);
    expect(await screen.findByText(/Sandbox payment successful/)).toBeTruthy();
    expect(await screen.findByText(/Sandbox subscription receipt/)).toBeTruthy();
    expect(mock.api).toHaveBeenCalledWith(
      "/billing/orders/order/simulate",
      { method: "POST", body: JSON.stringify({ outcome: "SUCCEEDED" }) },
      true,
    );
  } finally {
    confirm.mockRestore();
  }
});
it("reads admin analytics and allows date range changes", async () => {
  mock.api.mockImplementation(async (path: string) => ({
    days: path.endsWith("30") ? 30 : 7,
    timezone: "UTC",
    starts: 4,
    viewers: 2,
    completed: 1,
    openSessions: 0,
    daily: [{ day: "2026-12-18", starts: 4, completed: 1 }],
    top: [{ id: "title", title: "Test film", starts: 4, completed: 1 }],
    sandbox: { successfulPayments: 1, failedPayments: 0, amountPaise: 9900 },
  }));
  wrap(<Analytics user={{ ...user, role: "ADMIN" }} />);
  expect(await screen.findByText("Test film")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "30" } });
  await waitFor(() => expect(mock.api).toHaveBeenCalledWith("/admin/analytics?days=30", {}, true));
});
