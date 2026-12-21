"use client";

import type { AuthUser } from "@krikbuzz/contracts";
import { CircleUserRound, LogOut } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { loadAccount, signOut } from "../_auth/client";

type AccountState =
  | { status: "loading" | "unavailable" | "signed-out" }
  | { status: "signed-in"; user: AuthUser };

export function Account() {
  const [account, setAccount] = useState<AccountState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void loadAccount().then((user) => {
      if (active) setAccount(user ? { status: "signed-in", user } : { status: "signed-out" });
    }, () => {
      if (active) setAccount({ status: "unavailable" });
    });
    return () => { active = false; };
  }, [attempt]);

  async function logout() {
    setPending(true);
    setError("");
    try {
      await signOut();
      setAccount({ status: "signed-out" });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "You’re still signed in. Try again shortly.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="mx-auto max-w-xl py-4 sm:py-8">
      <div className="surface space-y-4 p-6 sm:p-8">
        <span className="grid size-12 place-items-center rounded-xl bg-mint text-pitch"><CircleUserRound size={23} aria-hidden="true" /></span>
        <h1 className="text-3xl font-extrabold tracking-[-.05em] sm:text-4xl">Your account</h1>
        {account.status === "loading" && <p role="status" className="text-muted">Loading your account…</p>}
        {account.status === "unavailable" && (
          <>
            <p role="alert">Your account is temporarily unavailable.</p>
            <button type="button" className="text-pitch underline" onClick={() => {
              setAccount({ status: "loading" });
              setAttempt((value) => value + 1);
            }}>Try again</button>
          </>
        )}
        {account.status === "signed-out" && (
          <div className="flex flex-wrap gap-3">
            <Link className="action-primary" href="/login">Sign in</Link>
            <Link className="action-secondary" href="/signup">Create an account</Link>
          </div>
        )}
        {account.status === "signed-in" && (
          <>
            <h2 className="break-words text-xl font-semibold">{account.user.name}</h2>
            <p className="break-words text-muted">{account.user.email}</p>
            {account.user.role === "admin" && <Link className="block text-sm text-pitch underline" href="/admin/matches/demo">Simulate the demo match</Link>}
            {error && <p role="alert" className="text-sm text-danger">{error}</p>}
            <button type="button" onClick={logout} disabled={pending} className="action-secondary">
              <LogOut size={16} aria-hidden="true" />{pending ? "Signing out…" : "Sign out"}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
