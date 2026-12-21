"use client";

import { ChevronDown, CircleUserRound, LogIn, LogOut } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getSessionUser, loadAccount, signOut, subscribeToSession } from "./client";

export function HeaderAuth() {
  const user = useSyncExternalStore(subscribeToSession, getSessionUser, () => null);
  const disclosure = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    void loadAccount().catch(() => {});
  }, []);

  function closeProfile() {
    if (disclosure.current) disclosure.current.open = false;
  }

  async function logout() {
    setPending(true);
    setError("");
    try {
      await signOut();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn’t sign out. Try again shortly.");
    } finally {
      setPending(false);
    }
  }

  if (!user) {
    return <Link className="action-secondary max-sm:px-3!" href="/login">
      <LogIn className="hidden sm:block" size={17} aria-hidden="true" />Login
    </Link>;
  }

  return (
    <details ref={disclosure} className="relative" onKeyDown={(event) => {
      if (event.key === "Escape" && event.currentTarget.open) {
        closeProfile();
        trigger.current?.focus();
      }
    }}>
      <summary ref={trigger} aria-label={`${user.name}, profile menu`}
        className="action-secondary cursor-pointer list-none max-sm:size-11 max-sm:p-0! [&::-webkit-details-marker]:hidden">
        <CircleUserRound size={17} aria-hidden="true" />
        <span className="hidden max-w-24 truncate sm:inline lg:max-w-36">{user.name}</span>
        <ChevronDown className="hidden sm:block" size={14} aria-hidden="true" />
      </summary>
      <div className="surface absolute top-full right-0 z-20 mt-2 w-60 space-y-3 p-4 text-sm shadow-lg">
        <div>
          <p className="font-extrabold break-words">{user.name}</p>
          <p className="text-muted break-words">{user.email}</p>
        </div>
        {user.role === "admin" && <Link className="block text-pitch underline" href="/admin/matches/demo" onNavigate={closeProfile}>
          Simulate the demo match
        </Link>}
        {error && <p role="alert" className="text-danger">{error}</p>}
        <button type="button" onClick={logout} disabled={pending} className="action-secondary w-full">
          <LogOut size={16} aria-hidden="true" />{pending ? "Signing out…" : "Sign out"}
        </button>
      </div>
    </details>
  );
}
