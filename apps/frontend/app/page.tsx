"use client";
import { Analytics, Billing, ForYou } from "../components/phase4";
import { Actions, Library } from "../components/viewer";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Studio } from "../components/studio";
import { AuthForm } from "../components/auth-form";
import {
  api,
  refresh,
  setSession,
  type User,
  type Session,
  type Plan,
  type Account,
  type Device,
  type Content,
  type Paginated,
} from "../lib/api";
const tags = [
  "bg-gradient-to-br from-indigo-900 via-slate-800 to-cyan-900",
  "bg-gradient-to-br from-teal-900 via-slate-800 to-indigo-950",
  "bg-gradient-to-br from-orange-950 via-slate-800 to-purple-950",
];
const money = (paise: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(paise / 100);
export default function Home() {
  const [user, setUser] = useState<User | null>(null),
    [restoring, setRestoring] = useState(true),
    [tab, setTab] = useState("Browse"),
    [message, setMessage] = useState("");
  const queryClient = useQueryClient();
  useEffect(() => {
    let live = true;
    refresh()
      .then((s) => {
        if (live) setUser(s.user);
      })
      .catch(() => {})
      .finally(() => {
        if (live) setRestoring(false);
      });
    return () => {
      live = false;
    };
  }, []);
  const onSession = (s: Session) => {
    setSession(s);
    queryClient.removeQueries({ queryKey: ["private"] });
    setUser(s.user);
    setTab("Account");
    setMessage("");
  };
  async function signOut() {
    try {
      await api("/auth/logout", { method: "POST", body: "{}" });
      setSession(null);
      setUser(null);
      queryClient.removeQueries({ queryKey: ["private"] });
      setTab("Browse");
      setMessage("");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Unable to sign out. Try again.");
    }
  }
  const tabs = [
    "Browse",
    "Plans",
    "Account",
    ...(user ? ["For you", "Library", "Billing"] : []),
    ...(user?.role === "ADMIN" ? ["Analytics"] : []),
    ...(user && ["ADMIN", "SUBSCRIPTION_SUPPORT"].includes(user.role) ? ["Staff"] : []),
    ...(user && ["ADMIN", "CONTENT_EDITOR", "MEDIA_OPS"].includes(user.role) ? ["Studio"] : []),
  ];
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-white/10 bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-4">
          <button
            className="flex items-center gap-2 text-xl font-extrabold tracking-tight"
            onClick={() => setTab("Browse")}
          >
            <span
              aria-hidden="true"
              className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-ink"
            >
              ▶
            </span>
            Stream<span className="text-accent">Sphere</span>
          </button>
          <nav aria-label="Main navigation" className="flex flex-wrap gap-1">
            {tabs.map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                aria-current={tab === t ? "page" : undefined}
                className={
                  "rounded-lg px-3 py-2 text-sm font-semibold " +
                  (tab === t ? "bg-white/10 text-white" : "text-slate-300 hover:text-white")
                }
              >
                {t}
              </button>
            ))}
          </nav>
          {user ? (
            <div className="flex items-center gap-3">
              <span className="hidden text-sm text-slate-300 sm:block">{user.displayName}</span>
              <button className="secondary" onClick={signOut}>
                Sign out
              </button>
            </div>
          ) : (
            <button className="btn text-sm" onClick={() => setTab("Account")}>
              Sign in
            </button>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-9 md:py-12">
        {tab === "Library" && user && <Library user={user} />}
        {message && (
          <p role="alert" className="mb-4 rounded-lg bg-rose-950 p-3 text-rose-100">
            {message}
          </p>
        )}
        {tab === "Browse" && <Catalog user={user} onPlans={() => setTab("Plans")} />}
        {tab === "Plans" && <Plans onCheckout={() => setTab(user ? "Billing" : "Account")} />}
        {tab === "For you" && user && <ForYou key={user.id} user={user} />}
        {tab === "Billing" && user && <Billing key={user.id} user={user} />}
        {tab === "Analytics" && user?.role === "ADMIN" && <Analytics key={user.id} user={user} />}
        {tab === "Account" &&
          (restoring ? (
            <p role="status">Checking your session…</p>
          ) : user ? (
            <AccountPanel key={user.id} user={user} />
          ) : (
            <AuthForm onSession={onSession} />
          ))}
        {tab === "Staff" && user && ["ADMIN", "SUBSCRIPTION_SUPPORT"].includes(user.role) && (
          <Staff key={user.id} user={user} />
        )}
        {tab === "Studio" &&
          user &&
          ["ADMIN", "CONTENT_EDITOR", "MEDIA_OPS"].includes(user.role) && (
            <Studio key={user.id} user={user} />
          )}
        <footer className="mt-12 border-t border-white/10 pt-5 text-xs text-slate-400">
          StreamSphere · Phase 4 · Private streaming, recommendations and sandbox billing.
        </footer>
      </main>
    </div>
  );
}
function Catalog({ user, onPlans }: { user: User | null; onPlans: () => void }) {
  const [search, setSearch] = useState(""),
    [category, setCategory] = useState(""),
    [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["catalog", search, category, page],
    queryFn: () =>
      api<Paginated<Content>>(
        "/catalog?" +
          new URLSearchParams({ q: search, category, page: String(page), pageSize: "6" }),
      ),
  });
  const categories = useQuery({
    queryKey: ["categories"],
    queryFn: () => api<{ slug: string; name: string }[]>("/categories"),
  });
  return (
    <section>
      <div className="overflow-hidden rounded-3xl border border-indigo-400/20 bg-gradient-to-br from-indigo-950 via-panel to-ink p-8 md:p-12">
        <p className="text-xs font-semibold uppercase tracking-[.22em] text-violet-300">
          A world of stories
        </p>
        <h1 className="mt-4 max-w-xl text-4xl font-extrabold leading-tight md:text-5xl">
          Discover your next watch.
        </h1>
        <p className="mt-4 max-w-md text-slate-300">
          Explore a curated synthetic catalog, manage your viewing plan and register devices.
        </p>
        <button className="btn mt-6" onClick={onPlans}>
          Explore plans
        </button>
      </div>
      <div className="mt-9 flex flex-wrap items-end justify-between gap-4">
        <h2 className="text-2xl font-bold">Browse titles</h2>
        <div className="flex flex-wrap gap-2">
          <label className="sr-only" htmlFor="q">
            Search titles
          </label>
          <input
            id="q"
            className="field max-w-[220px]"
            placeholder="Search titles…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          <label htmlFor="category" className="sr-only">
            Category
          </label>
          <select
            id="category"
            className="field max-w-[180px]"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All categories</option>
            {categories.data?.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      {query.isPending ? (
        <p className="mt-5 muted" role="status">
          Loading catalog…
        </p>
      ) : query.error ? (
        <p className="mt-5 text-rose-300" role="alert">
          {query.error.message}{" "}
          <button className="underline" onClick={() => query.refetch()}>
            Retry
          </button>
        </p>
      ) : query.data.items.length === 0 ? (
        <p className="mt-5 muted">No matching titles.</p>
      ) : (
        <div className="mt-5 grid gap-4 sm:grid-cols-2 md:grid-cols-3">
          {query.data.items.map((c, i) => (
            <article
              key={c.id}
              className="overflow-hidden rounded-2xl border border-white/10 bg-panel"
            >
              <div className={"flex aspect-video items-end p-5 " + tags[i % tags.length]}>
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-white/80">
                    {c.category.name}
                  </p>
                  <h3 className="mt-1 text-2xl font-bold">{c.title}</h3>
                </div>
              </div>
              <div className="space-y-3 p-4">
                <p className="muted">{c.description}</p>
                <span className="inline-block rounded-full bg-white/10 px-3 py-1 text-xs">
                  {c.accessTier === "FREE" ? "Free" : "Subscriber access"}
                </span>
                {user ? (
                  <Actions user={user} title={c} />
                ) : (
                  <p className="muted">Sign in to watch available videos.</p>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {query.data && query.data.total > query.data.pageSize && (
        <div className="mt-5 flex gap-3">
          <button className="secondary" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </button>
          <button
            className="secondary"
            disabled={page * query.data!.pageSize >= query.data!.total}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}
function Plans({ onCheckout }: { onCheckout: () => void }) {
  const query = useQuery({ queryKey: ["plans"], queryFn: () => api<Plan[]>("/plans") });
  return (
    <section>
      <h1 className="text-3xl font-bold">Subscription plans</h1>
      <p className="muted mt-2">
        Synthetic assessment prices. Use sandbox checkout to simulate a paid subscription.
      </p>
      {query.error ? (
        <p role="alert" className="mt-6 text-rose-300">
          {query.error.message}
        </p>
      ) : query.isPending ? (
        <p className="mt-6">Loading plans…</p>
      ) : (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {query.data.map((plan) => (
            <article className="panel" key={plan.code}>
              <h2 className="text-xl font-bold">{plan.name}</h2>
              <p className="my-4 text-3xl font-bold">
                {money(plan.pricePaise)}
                <span className="text-sm font-normal text-slate-300"> / month</span>
              </p>
              <ul className="space-y-2 text-sm text-slate-300">
                <li>{plan.maxHeight}p maximum quality</li>
                <li>{plan.maxStreams} concurrent stream(s)</li>
                <li>{plan.maxDevices} registered device(s)</li>
                <li>{plan.premiumAccess ? "Premium catalog" : "Free catalog"}</li>
              </ul>
              {plan.pricePaise > 0 && (
                <button className="secondary mt-5" onClick={onCheckout}>
                  Sandbox checkout
                </button>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
function AccountPanel({ user }: { user: User }) {
  const queryClient = useQueryClient(),
    [label, setLabel] = useState("My laptop");
  const account = useQuery({
    queryKey: ["private", user.id, "account"],
    queryFn: () => api<Account>("/subscriptions/me", {}, true),
  });
  const devices = useQuery({
    queryKey: ["private", user.id, "devices"],
    queryFn: () => api<Device[]>("/devices", {}, true),
  });
  const registerDevice = useMutation({
    mutationFn: () => {
      let id = localStorage.getItem("streamsphere-device");
      if (!id) {
        id = crypto.randomUUID();
        localStorage.setItem("streamsphere-device", id);
      }
      return api<Device>(
        "/devices",
        { method: "POST", body: JSON.stringify({ label, externalId: id }) },
        true,
      );
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["private", user.id, "devices"] }),
  });
  const removeDevice = useMutation({
    mutationFn: (id: string) => api("/devices/" + id, { method: "DELETE" }, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["private", user.id, "devices"] }),
  });
  return (
    <section>
      <h1 className="text-3xl font-bold">Your account</h1>
      <p className="muted mt-2">
        {user.email} · {user.role.replaceAll("_", " ")}
      </p>
      <div className="mt-6 grid gap-5 md:grid-cols-2">
        <div className="panel">
          <h2 className="text-xl font-bold">Current plan</h2>
          {account.isPending ? (
            <p className="muted mt-4">Loading…</p>
          ) : account.error ? (
            <p role="alert" className="mt-4 text-rose-300">
              {account.error.message}
            </p>
          ) : (
            <>
              <p className="mt-4 text-3xl font-bold">
                {account.data.subscription?.plan.name ?? "No subscription"}
              </p>
              <p
                className={
                  account.data.entitlement.active ? "mt-2 text-emerald-300" : "mt-2 text-rose-300"
                }
              >
                {account.data.entitlement.active ? "Active entitlement" : "Inactive entitlement"}
              </p>
              <dl className="mt-5 space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt>Premium catalog</dt>
                  <dd>{account.data.entitlement.premiumAccess ? "Eligible" : "Unavailable"}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>Device limit</dt>
                  <dd>{account.data.entitlement.maxDevices}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>Stream limit</dt>
                  <dd>{account.data.entitlement.maxStreams}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>Expiry</dt>
                  <dd>
                    {account.data.entitlement.expiresAt
                      ? new Date(account.data.entitlement.expiresAt).toLocaleDateString()
                      : "No fixed expiry"}
                  </dd>
                </div>
              </dl>
            </>
          )}
        </div>
        <div className="panel">
          <h2 className="text-xl font-bold">Registered devices</h2>
          <form
            className="mt-4 flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              registerDevice.mutate();
            }}
          >
            <label className="label flex-1">
              Device label
              <input
                className="field mt-1"
                maxLength={60}
                required
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            <button className="btn" disabled={registerDevice.isPending}>
              Register browser
            </button>
          </form>
          {registerDevice.error && (
            <p className="mt-3 text-sm text-rose-300" role="alert">
              {registerDevice.error.message}
            </p>
          )}
          {removeDevice.error && (
            <p className="mt-3 text-sm text-rose-300" role="alert">
              {removeDevice.error.message}
            </p>
          )}
          {devices.isPending ? (
            <p className="muted mt-4">Loading devices…</p>
          ) : devices.error ? (
            <p className="mt-3 text-rose-300">{devices.error.message}</p>
          ) : devices.data.length === 0 ? (
            <p className="muted mt-4">No registered devices.</p>
          ) : (
            <ul className="mt-4 divide-y divide-white/10">
              {devices.data.map((d) => (
                <li className="flex items-center justify-between gap-3 py-3" key={d.id}>
                  <span className="text-sm">{d.label}</span>
                  <button
                    className="secondary"
                    onClick={() => removeDevice.mutate(d.id)}
                    disabled={removeDevice.isPending}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
function Staff({ user }: { user: User }) {
  const queryClient = useQueryClient(),
    [q, setQ] = useState(""),
    [target, setTarget] = useState(""),
    [plan, setPlan] = useState("PREMIUM"),
    [status, setStatus] = useState("ACTIVE"),
    [date, setDate] = useState("");
  const list = useQuery({
    queryKey: ["private", user.id, "staff", q],
    queryFn: () =>
      api<Paginated<User>>("/staff/users?" + new URLSearchParams({ q, pageSize: "50" }), {}, true),
  });
  const change = useMutation({
    mutationFn: () =>
      api(
        "/staff/users/" + target + "/subscription",
        {
          method: "PATCH",
          body: JSON.stringify({
            planCode: plan,
            status,
            expiresAt: plan === "FREE" ? null : new Date(date + "T23:59:59Z").toISOString(),
          }),
        },
        true,
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["private"] }),
  });
  const suspend = useMutation({
    mutationFn: (u: User) =>
      api(
        "/admin/users/" + u.id + "/status",
        {
          method: "PATCH",
          body: JSON.stringify({ status: u.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" }),
        },
        true,
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["private", user.id, "staff"] }),
  });
  return (
    <section>
      <h1 className="text-3xl font-bold">Support workspace</h1>
      <p className="muted mt-2">Synthetic account and subscription administration.</p>
      <div className="panel mt-6">
        <label className="label">
          Search accounts
          <input
            className="field mt-2 max-w-md"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Email or display name"
          />
        </label>
        {list.error ? (
          <p className="mt-4 text-rose-300" role="alert">
            {list.error.message}
          </p>
        ) : list.isPending ? (
          <p className="mt-4 muted">Loading users…</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[580px] text-left text-sm">
              <thead className="text-slate-300">
                <tr>
                  <th className="py-2">Account</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {list.data.items.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3">{u.email}</td>
                    <td>{u.role}</td>
                    <td>{u.status}</td>
                    <td className="flex flex-wrap gap-2 py-2">
                      <button className="secondary" onClick={() => setTarget(u.id)}>
                        Select
                      </button>
                      {user.role === "ADMIN" && u.id !== user.id && (
                        <button
                          className="secondary"
                          onClick={() => suspend.mutate(u)}
                          disabled={suspend.isPending}
                        >
                          {u.status === "ACTIVE" ? "Suspend" : "Activate"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {suspend.error && (
          <p role="alert" className="mt-3 text-rose-300">
            {suspend.error.message}
          </p>
        )}
      </div>
      {target && (
        <form
          className="panel mt-5 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            change.mutate();
          }}
        >
          <h2 className="text-xl font-bold">Update sandbox subscription</h2>
          <p className="muted">{list.data?.items.find((u) => u.id === target)?.email ?? target}</p>
          <label className="label">
            Plan
            <select className="field mt-1" value={plan} onChange={(e) => setPlan(e.target.value)}>
              {["FREE", "BASIC", "PREMIUM", "ULTIMATE"].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <label className="label">
            Status
            <select
              className="field mt-1"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option>ACTIVE</option>
              <option>CANCELED</option>
            </select>
          </label>
          {plan !== "FREE" && (
            <label className="label">
              Expiry date (UTC, end of day)
              <input
                type="date"
                className="field mt-1"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
          )}
          <button className="btn" disabled={change.isPending}>
            Save subscription
          </button>
          {change.error && (
            <p role="alert" className="text-rose-300">
              {change.error.message}
            </p>
          )}
          {change.isSuccess && (
            <p role="status" className="text-emerald-300">
              Subscription updated.
            </p>
          )}
        </form>
      )}
    </section>
  );
}
