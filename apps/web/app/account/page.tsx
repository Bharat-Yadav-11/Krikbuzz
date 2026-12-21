import type { Metadata } from "next";
import { Account } from "./account";

export const metadata: Metadata = { title: "Account | Krikbuzz Live" };

export default function AccountPage() {
  return <Account />;
}
