import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { AuthForm } from "../components/auth-form";
import * as helpers from "../lib/api";
afterEach(() => vi.restoreAllMocks());
describe("Authentication form", () => {
  it("shows validation and does not contact API for invalid input", () => {
    const request = vi.spyOn(helpers, "api");
    render(<AuthForm onSession={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByRole("alert")).toHaveTextContent("valid email");
    expect(request).not.toHaveBeenCalled();
  });
  it("returns the session on successful login", async () => {
    const session = {
      user: {
        id: "1",
        email: "free@streamsphere.example",
        displayName: "Free Demo",
        role: "VIEWER",
        status: "ACTIVE",
      },
      accessToken: "signed",
      expiresIn: 300,
    };
    vi.spyOn(helpers, "api").mockResolvedValue(session);
    const onSession = vi.fn();
    render(<AuthForm onSession={onSession} />);
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: session.user.email },
    });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(onSession).toHaveBeenCalledWith(session));
  });
  it("displays a safe login failure", async () => {
    vi.spyOn(helpers, "api").mockRejectedValue(
      new helpers.ApiError("Invalid email or password.", 401, "INVALID_CREDENTIALS"),
    );
    render(<AuthForm onSession={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "test@example.org" },
    });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password.");
  });
});
