import "@fontsource-variable/manrope";
import { ArrowUpRight, CircleUserRound } from "lucide-react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { RegisterServiceWorker } from "./pwa";
import { ThemeToggle } from "./theme-toggle";

import "./globals.css";

export const metadata: Metadata = {
  title: "Krikbuzz Live",
  description: "Follow live cricket scores, ball-by-ball commentary, and fan predictions.",
  icons: { icon: "/krikbuzz-192.png" }
};

const themeScript = `try{const theme=localStorage.getItem('krikbuzz.theme');if(theme==='light'||theme==='dark')document.documentElement.dataset.theme=theme}catch{}`;

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body className="flex min-h-screen flex-col antialiased">
        <RegisterServiceWorker />
        <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-surface focus:p-3">Skip to content</a>
        <header className="border-b border-divider bg-surface">
          <div className="site-shell flex min-h-[68px] items-center justify-between gap-4 sm:min-h-[76px]">
            <Link className="flex shrink-0 items-center gap-2.5" href="/" aria-label="Krikbuzz Live home">
              <Image src="/krikbuzz-192.png" width={40} height={40} alt="" className="size-9 rounded-[10px] sm:size-10" />
              <span className="text-[1.2rem] leading-none font-extrabold tracking-[-.06em] sm:text-[1.4rem]">Krikbuzz<span className="ml-1 font-bold text-pitch">Live</span></span>
            </Link>
            <nav aria-label="Main navigation" className="hidden items-center gap-8 text-sm font-bold md:flex">
              <Link className="transition hover:text-pitch" href="/#matches">Matches</Link>
              <Link className="flex items-center gap-1.5 text-muted transition hover:text-pitch" href="/matches/demo">
                Match centre <ArrowUpRight size={14} aria-hidden="true" />
              </Link>
            </nav>
            <div className="flex shrink-0 items-center gap-2">
              <ThemeToggle />
              <Link className="action-secondary shrink-0 max-sm:size-11 max-sm:p-0!" href="/account" aria-label="Account">
                <CircleUserRound size={17} aria-hidden="true" /><span className="hidden sm:inline">Account</span>
              </Link>
            </div>
          </div>
        </header>
        <main id="content" className="site-shell flex-1 py-5 sm:py-8 lg:py-10">
          {children}
        </main>
        <footer className="border-t border-divider bg-surface">
          <div className="site-shell flex flex-wrap items-center justify-between gap-x-5 gap-y-2 py-5 text-sm text-muted">
            <Link href="/" className="font-extrabold text-ink">Krikbuzz Live</Link>
            <Link href="/#matches" className="font-semibold hover:underline">Browse matches</Link>
          </div>
        </footer>
      </body>
    </html>
  );
}
