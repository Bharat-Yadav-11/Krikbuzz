import type { Metadata } from "next";
import { AuthForm } from "../_auth/auth-form";

export const metadata: Metadata = { title: "Create an account | Krikbuzz Live" };

export default function SignupPage() {
  return <AuthForm mode="signup" />;
}
