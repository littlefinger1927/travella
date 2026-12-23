import type { Metadata } from "next";
import Link from "next/link";
import { Bricolage_Grotesque, Public_Sans } from "next/font/google";
import "./globals.css";

const display = Bricolage_Grotesque({
  variable: "--font-display",
  subsets: ["latin"],
  axes: ["opsz", "wdth"],
});

const body = Public_Sans({
  variable: "--font-body",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "TRAVELLA",
  description: "Plan group trips together",
};

function Wordmark() {
  return (
    <Link href="/" aria-label="Travella home" className="inline-flex items-center gap-2.5 no-underline">
      <svg width="34" height="20" viewBox="0 0 34 20" aria-hidden>
        <circle cx="10" cy="10" r="9" fill="#F08A24" />
        <circle cx="17" cy="10" r="9" fill="#12A39A" />
        <circle cx="24" cy="10" r="9" fill="#8B4FB8" />
      </svg>
      <span className="display text-xl text-ink">Travella</span>
    </Link>
  );
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <header className="page flex h-16 shrink-0 items-center justify-between gap-4">
          <Wordmark />
          <nav aria-label="Main">
            <Link href="/plan" className="inline-flex min-h-11 items-center font-semibold text-ink underline-offset-4 hover:underline">
              Plan a trip
            </Link>
          </nav>
        </header>
        {children}
      </body>
    </html>
  );
}
