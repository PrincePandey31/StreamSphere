"use client";
import { useState } from "react";
import { z } from "zod";
import { api, type Session } from "../lib/api";
export const credentialsSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});
const registrationSchema = credentialsSchema.extend({
  displayName: z.string().trim().min(2).max(80),
  password: z.string().min(12).max(128),
});
export function AuthForm({ onSession }: { onSession: (value: Session) => void }) {
  const [register, setRegister] = useState(false),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [displayName, setDisplayName] = useState("");
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const parsed = register
      ? registrationSchema.safeParse({ email, password, displayName })
      : credentialsSchema.safeParse({ email, password });
    if (!parsed.success) {
      setError(
        register
          ? "Enter a valid email, name and password of at least 12 characters."
          : "Enter a valid email and password.",
      );
      return;
    }
    setBusy(true);
    try {
      onSession(
        await api<Session>(register ? "/auth/register" : "/auth/login", {
          method: "POST",
          body: JSON.stringify(parsed.data),
        }),
      );
      setPassword("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to sign in.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel max-w-lg" aria-labelledby="auth-heading">
      <h2 id="auth-heading" className="text-xl font-bold">
        {register ? "Create your account" : "Welcome back"}
      </h2>
      <p className="muted mt-2">
        {register
          ? "New accounts start on the Free plan."
          : "Sign in with a synthetic demo account or your own test account."}
      </p>
      <form className="mt-5 space-y-4" noValidate onSubmit={submit}>
        {register && (
          <label className="label">
            Display name
            <input
              className="field mt-1"
              autoComplete="name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </label>
        )}
        <label className="label">
          Email address
          <input
            className="field mt-1"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="label">
          Password
          <input
            className="field mt-1"
            type="password"
            autoComplete={register ? "new-password" : "current-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-rose-300">
            {error}
          </p>
        )}
        <button className="btn w-full" disabled={busy}>
          {busy ? "Please wait…" : register ? "Create account" : "Sign in"}
        </button>
      </form>
      <button
        className="mt-4 text-sm font-semibold text-violet-300 underline-offset-4 hover:underline"
        onClick={() => {
          setRegister(!register);
          setError("");
        }}
      >
        {register ? "Already registered? Sign in" : "New to StreamSphere? Register"}
      </button>
    </section>
  );
}
