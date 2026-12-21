"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { signIn } from "./client";

const inputClass = "mt-1 w-full rounded-lg border border-divider bg-white px-3 py-2.5 text-ink";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const signup = mode === "signup";
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    const credentials = {
      email: String(fields.get("email") ?? "").trim(),
      password: String(fields.get("password") ?? "")
    };
    setError("");
    setPending(true);
    try {
      await signIn(mode, signup
        ? { ...credentials, name: String(fields.get("name") ?? "").trim() }
        : credentials);
      router.replace("/account");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Try again in a moment.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="mx-auto max-w-md">
      <h1 className="text-4xl font-bold tracking-tight">{signup ? "Create an account" : "Sign in"}</h1>
      <form onSubmit={submit} aria-busy={pending} className="mt-6 space-y-5 rounded-2xl border border-divider bg-white p-6">
        {signup && (
          <label className="block text-sm font-medium">
            Display name
            <input className={inputClass} name="name" autoComplete="nickname" required maxLength={80} />
          </label>
        )}
        <label className="block text-sm font-medium">
          Email
          <input className={inputClass} name="email" type="email" autoComplete="username" required maxLength={254} />
        </label>
        <div className="text-sm font-medium">
          <label htmlFor="auth-password" className="block">Password</label>
          <input className={inputClass} name="password" type="password"
            id="auth-password"
            autoComplete={signup ? "new-password" : "current-password"}
            required minLength={signup ? 10 : undefined} maxLength={128}
            aria-describedby={signup ? "password-hint" : undefined} />
          {signup && <span id="password-hint" className="mt-1 block text-muted">At least 10 characters</span>}
        </div>
        {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
        <button disabled={pending} className="w-full rounded-lg bg-pitch px-4 py-2.5 font-semibold text-white disabled:opacity-60">
          {pending ? (signup ? "Creating account…" : "Signing in…") : (signup ? "Create account" : "Sign in")}
        </button>
        <Link className="block text-center text-sm font-medium text-pitch underline" href={signup ? "/login" : "/signup"}>
          {signup ? "Already have an account? Sign in" : "Create an account"}
        </Link>
      </form>
    </section>
  );
}
