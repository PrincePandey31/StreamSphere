"use client";
import { useState, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type User, type Plan } from "../lib/api";
import { Actions } from "./viewer";

const money = (paise: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(paise / 100);
const date = (s: string) => new Date(s).toLocaleString();
type Recommendation = {
  content: {
    id: string;
    title: string;
    description: string;
    category: { name: string };
    accessTier: string;
    assets: { durationMs: number }[];
  };
  reason: string;
};
type Order = {
  id: string;
  planCode: string;
  amountPaise: number;
  status: string;
  createdAt: string;
  expiresAt: string;
  subscriptionExpiresAt: string | null;
};
type Inbox = {
  transport: string;
  items: { id: string; subject: string; body: string; recipient: string; createdAt: string }[];
};
const request = <T,>(path: string, body: unknown) =>
  api<T>(path, { method: "POST", body: JSON.stringify(body) }, true);

export function ForYou({ user }: { user: User }) {
  const q = useQuery({
    queryKey: ["private", user.id, "recommendations"],
    queryFn: () =>
      api<{ items: Recommendation[]; strategy: string; active: boolean }>(
        "/recommendations",
        {},
        true,
      ),
  });
  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">For you</h1>
          <p className="muted mt-2">Suggestions based on your viewing history and saved titles.</p>
        </div>
        <button className="secondary" disabled={q.isFetching} onClick={() => void q.refetch()}>
          Refresh suggestions
        </button>
      </div>
      {q.isPending ? (
        <p className="muted mt-6">Finding titles…</p>
      ) : q.error ? (
        <p role="alert" className="mt-6 text-rose-300">
          {q.error.message}
        </p>
      ) : !q.data.active ? (
        <p className="panel mt-6">
          Your subscription is inactive. Choose a plan to unlock available recommendations.
        </p>
      ) : !q.data.items.length ? (
        <p className="panel mt-6">No new matching titles. Check Browse for more.</p>
      ) : (
        <>
          {q.data.strategy === "cold-start" && (
            <p className="muted mt-4">
              Start watching or add titles to a playlist to personalize this list.
            </p>
          )}
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {q.data.items.map(({ content: c, reason }) => (
              <article key={c.id} className="panel flex flex-col gap-4">
                <div>
                  <p className="text-xs font-semibold text-violet-300">
                    {c.category.name} · {c.accessTier === "FREE" ? "Free" : "Premium"}
                  </p>
                  <h2 className="mt-2 text-xl font-bold">{c.title}</h2>
                  <p className="muted mt-2">{c.description}</p>
                </div>
                <p className="text-sm text-emerald-300">{reason}</p>
                <div className="mt-auto">
                  <Actions user={user} title={c} />
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
export function Billing({ user }: { user: User }) {
  const qc = useQueryClient(),
    [selected, setSelected] = useState("BASIC"),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [problem, setProblem] = useState("");
  const currentRequest = useRef<{ key: string; plan: string } | null>(null);
  const orders = useQuery({
    queryKey: ["private", user.id, "billing"],
    queryFn: () =>
      api<{ enabled: boolean; mode: string; orders: Order[] }>("/billing/orders", {}, true),
  });
  const inbox = useQuery({
    queryKey: ["private", user.id, "notifications"],
    queryFn: () => api<Inbox>("/notifications", {}, true),
  });
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<Plan[]>("/plans") });
  const plan = plans.data?.find((p) => p.code === selected);
  async function act(task: () => Promise<Order>, message: (value: Order) => string) {
    setBusy(true);
    setNotice("");
    setProblem("");
    try {
      const order = await task();
      setNotice(message(order));
      await qc.invalidateQueries({ queryKey: ["private", user.id] });
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function create() {
    if (!currentRequest.current || currentRequest.current.plan !== selected)
      currentRequest.current = { key: crypto.randomUUID(), plan: selected };
    const key = currentRequest.current.key;
    await act(
      async () => {
        const order = await request<Order>("/billing/orders", {
          planCode: selected,
          requestKey: key,
        });
        currentRequest.current = null;
        return order;
      },
      (o) => "Order created for " + money(o.amountPaise) + ". Choose a simulated outcome below.",
    );
  }
  function settle(o: Order, outcome: "SUCCEEDED" | "FAILED") {
    if (
      outcome === "SUCCEEDED" &&
      !window.confirm(
        "Simulate payment of " +
          money(o.amountPaise) +
          " for " +
          o.planCode +
          "? This changes your sandbox subscription.",
      )
    )
      return;
    void act(
      () => request<Order>("/billing/orders/" + o.id + "/simulate", { outcome }),
      (v) =>
        v.status === "SUCCEEDED"
          ? "Sandbox payment successful. Your plan is active. Receipt captured below."
          : v.status === "FAILED"
            ? "Declined. Your subscription is unchanged."
            : "Order expired. Create another order.",
    );
  }
  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Sandbox billing</h1>
        <p className="muted mt-2">
          Simulate subscription checkout. No real money is charged and no card details are
          collected.
        </p>
      </div>
      {problem && (
        <p role="alert" className="rounded-lg bg-rose-950 p-3 text-rose-100">
          {problem}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-lg bg-emerald-950 p-3 text-emerald-100">
          {notice}
        </p>
      )}
      {orders.error && <p role="alert">{orders.error.message}</p>}
      {orders.data && !orders.data.enabled && (
        <p role="status" className="panel">
          Sandbox payments are disabled by the server. Existing receipts are still available.
        </p>
      )}
      <div className="panel grid gap-4 md:grid-cols-2">
        <div>
          <h2 className="text-xl font-bold">Create payment order</h2>
          <label className="label mt-4">
            Choose paid plan
            <select
              className="field mt-2"
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              disabled={busy}
            >
              {plans.data
                ?.filter((p) => p.pricePaise > 0)
                .map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name} — {money(p.pricePaise)}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <div className="flex flex-col justify-between gap-3">
          <div>
            <span className="muted">Simulated charge</span>
            <p className="text-3xl font-bold">{plan ? money(plan.pricePaise) : "—"}</p>
            <p className="muted mt-1">
              30 days of access. Renewals of an active matching plan extend its expiry. Changing
              plan starts a new 30-day period, with no credit for unused time.
            </p>
          </div>
          <button
            className="btn"
            disabled={busy || !plan || !orders.data?.enabled}
            onClick={() => void create()}
          >
            Create sandbox order
          </button>
        </div>
        {plans.error && <p role="alert">{plans.error.message}</p>}
      </div>
      <div className="panel">
        <h2 className="text-xl font-bold">Payment history</h2>
        {orders.isPending ? (
          <p className="muted">Loading orders…</p>
        ) : !orders.data?.orders.length ? (
          <p className="muted mt-3">No payment orders yet.</p>
        ) : (
          <div className="mt-3 divide-y divide-white/10">
            {orders.data.orders.map((o) => (
              <div key={o.id} className="flex flex-wrap justify-between gap-3 py-4">
                <div>
                  <p className="font-semibold">
                    {o.planCode} · {money(o.amountPaise)}
                  </p>
                  <p className="muted">
                    {date(o.createdAt)} · {o.status}
                  </p>
                  <p className="text-xs text-slate-400 break-all">{o.id}</p>
                  {o.subscriptionExpiresAt && (
                    <p className="muted">Access until {date(o.subscriptionExpiresAt)}</p>
                  )}
                </div>
                {o.status === "PENDING" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      className="btn"
                      disabled={
                        busy || !orders.data?.enabled || Date.parse(o.expiresAt) <= Date.now()
                      }
                      onClick={() => settle(o, "SUCCEEDED")}
                    >
                      Simulate success
                    </button>
                    <button
                      className="secondary"
                      disabled={busy || !orders.data?.enabled}
                      onClick={() => settle(o, "FAILED")}
                    >
                      {Date.parse(o.expiresAt) <= Date.now() ? "Mark expired" : "Simulate failure"}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="panel">
        <h2 className="text-xl font-bold">Email sandbox</h2>
        <p className="muted mt-1">
          Payment notifications are captured locally. Emails are never sent externally.
        </p>
        {inbox.error && <p role="alert">{inbox.error.message}</p>}
        {inbox.isPending ? (
          <p className="muted">Loading receipts…</p>
        ) : !inbox.data?.items.length ? (
          <p className="muted mt-3">No messages yet.</p>
        ) : (
          <div className="mt-3 space-y-2">
            {inbox.data.items.map((m) => (
              <details key={m.id} className="rounded-lg border border-white/10 p-4">
                <summary className="cursor-pointer font-semibold">
                  {m.subject} · <span className="muted">{date(m.createdAt)}</span>
                </summary>
                <p className="muted mt-3">To {m.recipient}</p>
                <pre className="mt-2 whitespace-pre-wrap break-words text-sm">{m.body}</pre>
              </details>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
type AnalyticsData = {
  days: number;
  timezone: string;
  starts: number;
  viewers: number;
  completed: number;
  openSessions: number;
  daily: { day: string; starts: number; completed: number }[];
  top: { id: string; title: string; starts: number; completed: number }[];
  sandbox: { successfulPayments: number; failedPayments: number; amountPaise: number };
};
export function Analytics({ user }: { user: User }) {
  const [days, setDays] = useState(7);
  const q = useQuery({
    queryKey: ["private", user.id, "analytics", days],
    queryFn: () => api<AnalyticsData>("/admin/analytics?days=" + days, {}, true),
  });
  const a = q.data,
    max = Math.max(1, ...(a?.daily.map((d) => d.starts) ?? []));
  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Viewing analytics</h1>
          <p className="muted mt-2">
            Playback sessions opened and client-reported completions, grouped by UTC start date.
          </p>
        </div>
        <div className="flex gap-2">
          <select
            className="field"
            aria-label="Date range"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
          </select>
          <button className="secondary" onClick={() => void q.refetch()} disabled={q.isFetching}>
            Refresh
          </button>
        </div>
      </div>
      {q.error ? (
        <p role="alert">{q.error.message}</p>
      ) : !a ? (
        <p className="muted">Loading metrics…</p>
      ) : (
        <>
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            {[
              ["Playback starts", a.starts],
              ["Unique viewers", a.viewers],
              ["Reported completions", a.completed],
              ["Open sessions now", a.openSessions],
            ].map(([label, value]) => (
              <article key={label} className="panel">
                <p className="muted">{label}</p>
                <p className="mt-3 text-3xl font-bold tabular-nums">{value}</p>
              </article>
            ))}
          </div>
          <div className="panel">
            <h2 className="text-xl font-bold">Daily playback</h2>
            <div className="mt-3 flex gap-4 text-sm">
              <span className="text-violet-300">Starts</span>
              <span className="text-emerald-300">Reported completions</span>
            </div>
            <div className="mt-6 overflow-x-auto">
              <div className="flex h-48 items-end gap-2" style={{ minWidth: a.daily.length * 32 }}>
                {a.daily.map((d) => (
                  <div
                    className="flex h-full flex-1 min-w-[26px] flex-col justify-end gap-2"
                    key={d.day}
                    title={d.day + ": " + d.starts + " starts, " + d.completed + " completions"}
                  >
                    <div className="flex h-36 items-end justify-center gap-0.5">
                      <div
                        className="w-2 rounded-t bg-violet-400"
                        style={{ height: (d.starts / max) * 100 + "%" }}
                      />
                      <div
                        className="w-2 rounded-t bg-emerald-400"
                        style={{ height: (d.completed / max) * 100 + "%" }}
                      />
                    </div>
                    <span className="text-center text-[10px] text-slate-300">{d.day.slice(5)}</span>
                  </div>
                ))}
              </div>
            </div>
            <details className="mt-3">
              <summary className="cursor-pointer text-sm">View daily values</summary>
              <table className="mt-2 w-full text-sm">
                <thead>
                  <tr className="text-left">
                    <th>Date (UTC)</th>
                    <th>Starts</th>
                    <th>Completions</th>
                  </tr>
                </thead>
                <tbody>
                  {a.daily.map((d) => (
                    <tr key={d.day}>
                      <td>{d.day}</td>
                      <td>{d.starts}</td>
                      <td>{d.completed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="panel">
              <h2 className="text-xl font-bold">Most opened titles</h2>
              {a.top.length ? (
                <table className="mt-3 w-full text-sm">
                  <thead>
                    <tr className="text-left">
                      <th>Title</th>
                      <th>Starts</th>
                      <th>Complete</th>
                    </tr>
                  </thead>
                  <tbody>
                    {a.top.map((t) => (
                      <tr key={t.id} className="border-t border-white/10">
                        <td className="py-2 pr-2">{t.title}</td>
                        <td>{t.starts}</td>
                        <td>{t.completed}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="muted mt-4">No sessions in this period.</p>
              )}
            </div>
            <div className="panel">
              <h2 className="text-xl font-bold">Sandbox payments</h2>
              <p className="mt-4 text-3xl font-bold">{money(a.sandbox.amountPaise)}</p>
              <p className="muted">Simulated successful order value</p>
              <div className="mt-4 flex gap-5">
                <p>{a.sandbox.successfulPayments} successful</p>
                <p>{a.sandbox.failedPayments} failed</p>
              </div>
              <p className="muted mt-2">No actual revenue.</p>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
