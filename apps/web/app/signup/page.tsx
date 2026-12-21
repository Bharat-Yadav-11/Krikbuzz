import type { Metadata } from "next";
import { AuthForm } from "../_auth/auth-form";
import { matchReturnPath } from "../_auth/return-path";

export const metadata: Metadata = { title: "Create an account | Krikbuzz Live" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  return <AuthForm mode="signup" returnPath={matchReturnPath((await searchParams).next)} />;
}
