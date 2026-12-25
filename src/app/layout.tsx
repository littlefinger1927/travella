import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Bricolage_Grotesque, Public_Sans } from "next/font/google";
import { PrimaryNav } from "@/components/PrimaryNav";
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

const DESCRIPTION = "Plan group trips together: free days, votes, plans and a shared budget.";

// Used only to turn the social preview image path into a full address. Set it to the real site address when hosted.
export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"),
  title: "TRAVELLA",
  description: DESCRIPTION,
  applicationName: "Travella",
  openGraph: {
    title: "Travella",
    description: DESCRIPTION,
    siteName: "Travella",
    type: "website",
    images: [{ url: "/photos/home-friends.jpg", width: 1600, height: 1067, alt: "Two friends sitting on a car roof, watching the sunset." }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Travella",
    description: DESCRIPTION,
    images: ["/photos/home-friends.jpg"],
  },
};

export const viewport: Viewport = {
  themeColor: "#1a39a3",
};

function Wordmark() {
  return (
    <Link href="/" aria-label="Travella home" className="inline-flex min-h-11 items-center gap-2.5 no-underline">
      <svg width="34" height="20" viewBox="0 0 34 20" aria-hidden>
        <circle cx="10" cy="10" r="9" fill="#F08A24" />
        <circle cx="17" cy="10" r="9" fill="#12A39A" />
        <circle cx="24" cy="10" r="9" fill="#8B4FB8" />
      </svg>
      <span className="display text-xl text-ink max-[460px]:hidden">Travella</span>
    </Link>
  );
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <header className="page flex min-h-16 shrink-0 flex-wrap items-center justify-between gap-x-2 sm:gap-x-4">
          <Wordmark />
          <PrimaryNav />
        </header>
        {children}
      </body>
    </html>
  );
}
