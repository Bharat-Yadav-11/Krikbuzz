import type { Metadata } from "next";
import { AuthForm } from "../_auth/auth-form";
import { matchReturnPath } from "../_auth/return-path";

export const metadata: Metadata = { title: "Sign in | Krikbuzz Live" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  return <AuthForm mode="login" returnPath={matchReturnPath((await searchParams).next)} />;
}
