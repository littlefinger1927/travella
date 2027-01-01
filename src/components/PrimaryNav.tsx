"use client";

import Link from "next/link";
import { Suspense } from "react";
import { usePathname } from "next/navigation";
import { emailSignIn } from "@/lib/features";
import { useAccountEmail } from "@/lib/sessionUser";

const LINKS = [
  { href: "/trips", label: "My Trips" },
  { href: "/plan", label: "Plan a trip" },
  { href: "/explore", label: "Explore" },
] as const;

/** Which primary link a path belongs to. The destination finder is part of planning. */
export function activeNavHref(pathname: string | null): string | null {
  if (!pathname) return null;
  const is = (base: string) => pathname === base || pathname.startsWith(`${base}/`);
  if (is("/trips")) return pathname === "/trips/new" ? null : "/trips";
  if (is("/plan") || is("/destinations")) return "/plan";
  if (is("/explore")) return "/explore";
  if (is("/account")) return "/account";
  return null;
}

function NavLinks({ current }: { current: string | null }) {
  const account = useAccountEmail();
  const links = [...LINKS, { href: "/account", label: account || !emailSignIn ? "Account" : "Sign in" }];
  return (
    <ul className="flex items-center justify-between sm:gap-3 min-[461px]:justify-end">
      {links.map((l) => {
        const active = l.href === current;
        return (
          <li key={l.href}>
            <Link
              href={l.href}
              aria-current={active ? "page" : undefined}
              className={`inline-flex min-h-11 items-center whitespace-nowrap px-1.5 max-[400px]:px-1 text-[0.95rem] underline-offset-[6px] hover:underline sm:px-3 sm:text-base ${
                active ? "font-bold underline decoration-2" : "font-semibold"
              }`}
            >
              {l.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function CurrentNav() {
  return <NavLinks current={activeNavHref(usePathname())} />;
}

/** Main navigation. The current page is bold and underlined, and marked for screen readers. */
export function PrimaryNav() {
  return (
    <nav aria-label="Main" className="ml-auto max-[460px]:-mx-1 max-[460px]:w-full">
      <Suspense fallback={<NavLinks current={null} />}>
        <CurrentNav />
      </Suspense>
    </nav>
  );
}
