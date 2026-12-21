import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { RegisterServiceWorker } from "./pwa";

import "./globals.css";

export const metadata: Metadata = {
  title: "Krikbuzz Live",
  description: "The live cricket match centre"
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <RegisterServiceWorker />
        <header className="border-b border-divider bg-white">
          <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-5 sm:px-8">
            <Link className="text-xl font-extrabold tracking-tight" href="/">
              Krikbuzz <span className="font-semibold text-pitch">Live</span>
            </Link>
            <Link className="text-sm font-medium text-pitch" href="/account">Account</Link>
          </div>
        </header>
        <main id="content" className="mx-auto max-w-5xl px-5 py-12 sm:px-8 sm:py-16">
          {children}
        </main>
      </body>
    </html>
  );
}
