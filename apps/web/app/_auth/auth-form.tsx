"use client";

import { ArrowLeft, ArrowRight, Eye, EyeOff } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { signIn } from "./client";

const inputClass = "mt-1.5 min-h-12 w-full rounded-xl border border-divider bg-soft px-3.5 py-2.5 text-ink";

export function AuthForm({ mode, returnPath }: { mode: "login" | "signup"; returnPath?: string }) {
  const signup = mode === "signup";
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const switchPath = `${signup ? "/login" : "/signup"}${returnPath ? `?next=${encodeURIComponent(returnPath)}` : ""}`;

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
      router.replace(returnPath ?? "/account");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Try again in a moment.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="surface mx-auto grid max-w-5xl overflow-hidden md:my-4 md:grid-cols-[.9fr_1fr]">
      <div aria-hidden="true" className="score-grid relative isolate hidden overflow-hidden md:block">
        <Image src="/cricket-night.webp" alt="" fill sizes="(max-width: 767px) 0px, 450px" className="object-cover object-[80%_45%]" />
        <div className="absolute inset-0 bg-linear-to-t from-[#082419]/45 via-transparent to-transparent" />
      </div>
      <div className="mx-auto w-full max-w-lg px-5 py-7 sm:px-8 sm:py-9 lg:px-12 lg:py-11">
      <Link href={returnPath ?? "/#matches"} className="inline-flex min-h-8 items-center gap-2 text-sm font-bold text-muted hover:text-pitch"><ArrowLeft size={16} aria-hidden="true" /> {returnPath ? "Back to the match" : "Back to matches"}</Link>
      <h1 className="mt-3 text-[clamp(2rem,5vw,3rem)] leading-[1.05] font-extrabold tracking-[-.065em]">{signup ? "Create an account" : "Sign in"}</h1>
      <p className="mt-2.5 text-sm leading-relaxed text-muted">{signup ? "Join the match chat and compete in next-over predictions." : "Continue with your Krikbuzz Live account."}</p>
      <form onSubmit={submit} aria-busy={pending} className="mt-6 space-y-4">
        {signup && (
          <label className="block text-sm font-extrabold">
            Display name
            <input className={inputClass} name="name" autoComplete="nickname" required maxLength={80} />
          </label>
        )}
        <label className="block text-sm font-extrabold">
          Email
          <input className={inputClass} name="email" type="email" autoComplete="username" required maxLength={254} />
        </label>
        <div className="text-sm font-extrabold">
          <label htmlFor="auth-password" className="block">Password</label>
          <div className="relative">
          <input className={`${inputClass} pr-12`} name="password" type={showPassword ? "text" : "password"}
            id="auth-password"
            autoComplete={signup ? "new-password" : "current-password"}
            required minLength={signup ? 10 : undefined} maxLength={128}
            aria-describedby={signup ? "password-hint" : undefined} />
          <button type="button" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((value) => !value)}
            className="absolute top-1.5 right-1 grid min-h-12 w-10 place-items-center rounded-lg text-muted hover:text-pitch">
            {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
          </button>
          </div>
          {signup && <span id="password-hint" className="mt-1.5 block text-xs font-semibold text-muted">At least 10 characters</span>}
        </div>
        {error && <p role="alert" className="rounded-xl bg-danger-bg px-3.5 py-2.5 text-sm font-semibold text-danger">{error}</p>}
        <button disabled={pending} className="action-primary w-full">
          {pending ? (signup ? "Creating account…" : "Signing in…") : (signup ? "Create account" : "Sign in")}
          {!pending && <ArrowRight size={16} aria-hidden="true" />}
        </button>
      </form>
      <p className="mt-5 border-t border-divider pt-4 text-center text-sm text-muted">
        {signup ? "Already have an account? " : "New to Krikbuzz? "}<Link className="font-extrabold text-pitch underline" href={switchPath}>{signup ? "Sign in" : "Create an account"}</Link>
      </p>
      </div>
    </section>
  );
}
