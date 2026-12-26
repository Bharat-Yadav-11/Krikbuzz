import type { AuthResponse, AuthUser, LoginInput, SignupInput } from "@krikbuzz/contracts";

let currentSession: AuthResponse | null = null;
let refreshAt = 0;
let pendingRefresh: Promise<AuthUser | null> | null = null;
let localSessionQueue = Promise.resolve();
const sessionListeners = new Set<() => void>();

export function getSessionUser() {
  return currentSession?.user ?? null;
}

export function subscribeToSession(listener: () => void) {
  sessionListeners.add(listener);
  return () => { sessionListeners.delete(listener); };
}

function setSession(session: AuthResponse | null) {
  const previousUser = getSessionUser();
  if (session && session.token !== currentSession?.token) {
    refreshAt = Date.now() + (session.user.role === "admin" ? 4 : 14) * 60_000;
  }
  currentSession = session;
  if (getSessionUser() !== previousUser) sessionListeners.forEach((listener) => listener());
}

function authRequest(path: string, init: RequestInit = {}) {
  return fetch(`/api/auth/${path}`, {
    ...init,
    cache: "no-store",
    credentials: "same-origin",
    signal: AbortSignal.timeout(10_000)
  });
}

async function withSessionLock<T>(work: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request("krikbuzz-auth-session", work);
  const result = localSessionQueue.then(work);
  localSessionQueue = result.then(() => {}, () => {});
  return result;
}

export async function signIn(mode: "login" | "signup", input: LoginInput | SignupInput) {
  await withSessionLock(async () => {
    const response = await authRequest(mode, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input)
    });

    if (!response.ok) {
      const errors: Record<number, string> = {
        400: "Check the details and try again.",
        401: "The email or password is incorrect.",
        409: "This account couldn’t be created. Try signing in if you already have an account.",
        429: "Too many attempts. Wait a little before trying again."
      };
      throw new Error(errors[response.status] ?? "Sign-in is temporarily unavailable. Try again shortly.");
    }
    setSession(await response.json() as AuthResponse);
  });
}

async function refreshSession() {
  const request = () => authRequest("refresh", { method: "POST", headers: { "X-Session-Probe": "optional" } });
  let response = await request();
  if (response.status === 409) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    response = await request();
  }
  if (response.status === 204 || response.status === 401) {
    setSession(null);
    return null;
  }
  if (!response.ok) throw new Error("Your session couldn’t be restored. Try again shortly.");
  setSession(await response.json() as AuthResponse);
  return getSessionUser();
}

export function loadAccount() {
  pendingRefresh ??= withSessionLock(async () => {
    if (currentSession && Date.now() < refreshAt) {
      const response = await authRequest("me", { headers: { Authorization: `Bearer ${currentSession.token}` } });
      if (response.ok) {
        const { user } = await response.json() as { user: AuthUser };
        setSession({ ...currentSession, user });
        return user;
      }
      if (response.status !== 401) throw new Error("Your account is temporarily unavailable.");
    }
    return refreshSession();
  }).finally(() => { pendingRefresh = null; });
  return pendingRefresh;
}

export async function signOut() {
  await withSessionLock(async () => {
    const headers = currentSession ? { Authorization: `Bearer ${currentSession.token}` } : undefined;
    const response = await authRequest("logout", { method: "POST", headers });
    if (!response.ok) throw new Error("You’re still signed in. Please try again.");
    setSession(null);
  });
}

export async function fanRequest(path: string, init: RequestInit = {}) {
  if (!currentSession || Date.now() >= refreshAt) await loadAccount();
  if (!currentSession) throw new Error("Sign in to use this feature.");

  const send = (token: string) => {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    return fetch(path, { ...init, headers, cache: "no-store", signal: AbortSignal.timeout(10_000) });
  };
  const token = currentSession.token;
  const response = await send(token);
  if (response.status !== 401) return response;
  if (currentSession?.token === token) refreshAt = 0;
  await loadAccount();
  if (!currentSession) throw new Error("Sign in to continue.");
  return send(currentSession.token);
}
