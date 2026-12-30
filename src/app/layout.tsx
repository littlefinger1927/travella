import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Archivo, Caveat, Doto, Work_Sans } from "next/font/google";
import { PrimaryNav } from "@/components/PrimaryNav";
import "./globals.css";

const display = Archivo({ variable: "--font-display", subsets: ["latin"], axes: ["wdth"] });
const body = Work_Sans({ variable: "--font-body", subsets: ["latin"] });
const stamp = Doto({ variable: "--font-stamp", subsets: ["latin"], weight: "900" });
const caption = Caveat({ variable: "--font-caption", subsets: ["latin"], weight: "700" });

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
  themeColor: "#123d32",
};

function Wordmark() {
  return (
    <Link href="/" aria-label="Travella home" className="inline-flex min-h-11 items-center no-underline">
      <span className="display text-[1.6rem]" style={{ fontStretch: "125%" }}>
        Travella
      </span>
    </Link>
  );
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${stamp.variable} ${caption.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <header className="site-header page flex min-h-16 shrink-0 flex-wrap items-center justify-between gap-x-2 sm:gap-x-4">
          <Wordmark />
          <PrimaryNav />
        </header>
        {children}
      </body>
    </html>
  );
}
