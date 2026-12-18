export type User = { id: string; email: string; displayName: string; role: string; status: string };
export type Session = { user: User; accessToken: string; expiresIn: number };
export type Plan = {
  code: string;
  name: string;
  pricePaise: number;
  maxDevices: number;
  maxStreams: number;
  maxHeight: number;
  premiumAccess: boolean;
};
export type Entitlement = {
  active: boolean;
  planCode: string | null;
  expiresAt: string | null;
  premiumAccess: boolean;
  maxDevices: number;
  maxStreams: number;
  maxHeight: number;
};
export type Account = {
  subscription: { status: string; plan: Plan; expiresAt: string | null } | null;
  entitlement: Entitlement;
};
export type Device = { id: string; externalId: string; label: string; createdAt: string };
export type Content = {
  assets?: { durationMs: number }[];
  id: string;
  slug: string;
  title: string;
  description: string;
  type: string;
  accessTier: string;
  category: { slug: string; name: string };
};
export type Paginated<T> = { items: T[]; page: number; pageSize: number; total: number };
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
  ) {
    super(message);
  }
}
let session: Session | null = null;
let refreshFlight: Promise<Session> | null = null;
let generation = 0;
export function setSession(value: Session | null) {
  generation++;
  session = value;
}
async function request<T>(path: string, options: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", "Bearer " + token);
  let response: Response;
  try {
    response = await fetch("/api/v1" + path, {
      ...options,
      headers,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new ApiError("Unable to connect to StreamSphere.", 0, "NETWORK_ERROR");
  }
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok)
    throw new ApiError(
      body?.error?.message ?? "Service temporarily unavailable.",
      response.status,
      body?.error?.code ?? "REQUEST_FAILED",
    );
  if (!body || !("data" in body))
    throw new ApiError("Unexpected API response.", 502, "INVALID_RESPONSE");
  return body.data as T;
}
export function refresh(): Promise<Session> {
  if (!refreshFlight) {
    const before = generation;
    refreshFlight = request<Session>("/auth/refresh", { method: "POST", body: "{}" })
      .then((value) => {
        if (before !== generation)
          throw new ApiError("Session changed. Sign in again.", 401, "SESSION_CHANGED");
        if (session && session.user.id !== value.user.id) {
          session = null;
          throw new ApiError("Session changed. Sign in again.", 401, "SESSION_CHANGED");
        }
        session = value;
        return value;
      })
      .finally(() => {
        refreshFlight = null;
      });
  }
  return refreshFlight;
}
export async function api<T>(
  path: string,
  options: RequestInit = {},
  authenticated = false,
): Promise<T> {
  if (!authenticated) return request<T>(path, options);
  if (!session) throw new ApiError("Sign in to continue.", 401, "AUTH_REQUIRED");
  const old = session;
  try {
    return await request<T>(path, options, old.accessToken);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    if (!session || session.user.id !== old.user.id) throw error;
    const next = session.accessToken !== old.accessToken ? session : await refresh();
    return request<T>(path, options, next.accessToken);
  }
}
