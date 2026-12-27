import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy | TRAVELLA",
  description: "What Travella stores, who handles it and how to delete it.",
};

const h2 = "display mt-8 text-2xl";
const contact = process.env.NEXT_PUBLIC_CONTACT_EMAIL;

export default function PrivacyPage() {
  return (
    <main className="page flex-1 pb-20">
      <div className="mx-auto mt-4 max-w-2xl">
        <h1 className="display text-4xl">Privacy</h1>

        <h2 className={h2}>What is stored</h2>
        <ul className="mt-2 list-disc pl-5">
          <li>Your email address, if you enter it to sign in.</li>
          <li>The names people type when they create or join a trip.</li>
          <li>What goes into a trip: dates, free days, votes, ideas, itinerary, expenses, payments, budgets, booking records, saved plans and most planner answers. Everyone in the trip can see it.</li>
          <li>Your spending limit. It is private unless you choose to share it. Once enough people have set one, the group sees one rounded typical figure.</li>
          <li>Technical records of signing in, including as a guest: IP address, browser type and a log of sign-in events.</li>
          <li>In your browser: your session, activities you saved, and while you are signing in, your email address and a short-lived code that moves your trips over.</li>
        </ul>

        <h2 className={h2}>What is not stored</h2>
        <p className="mt-2">Passwords, payment details and the city you say you are leaving from.</p>
        <p className="mt-2">
          The planner&apos;s dietary and access answers are not saved as answers. If you choose to include reminders when you save a plan,
          wording such as &quot;look for vegetarian options&quot; is saved in the plan and everyone in the trip can see it. The activities
          in a saved plan can also reflect your answers.
        </p>

        <h2 className={h2}>Who else handles it</h2>
        <ul className="mt-2 list-disc pl-5">
          <li>The companies that host the site and its database.</li>
          <li>Cloudflare, when its bot check is switched on.</li>
          <li>The email service that delivers sign-in codes.</li>
          <li>
            Activity partners, when switched on. They receive the destination and search words, not your name or email. Their pictures
            load from their own servers, which see your IP address.
          </li>
        </ul>

        <h2 className={h2}>Deleting it</h2>
        <p className="mt-2">
          Use{" "}
          <Link href="/account" className="underline underline-offset-2">
            Delete my data
          </Link>
          . It deletes the account or guest you are using now and removes you from its trips. A trip you organize passes to someone else in
          it, or is deleted if nobody else is there. Trips you joined on another browser without signing in are not included: use Delete my
          data on that browser.
        </p>
        <p className="mt-3 font-semibold">What stays afterwards</p>
        <ul className="mt-2 list-disc pl-5">
          <li>What you added to trips that go on, such as expenses and ideas, under &quot;Former member&quot;.</li>
          <li>
            Your name where it is written inside text. An itinerary or budget item taken from a saved plan has a note that says who saved
            the plan (&quot;saved by&quot; and the name), and deleting your data does not change that note. Anything anyone typed about you stays too.
          </li>
          <li>The sign-in log, which can still include your email address.</li>
          <li>Activities you saved in your browser, until you clear the browser&apos;s data.</li>
        </ul>
        {contact && (
          <>
            <h2 className={h2}>Contact</h2>
            <p className="mt-2">
              For a question or a deletion request, email{" "}
              <a href={`mailto:${contact}`} className="underline underline-offset-2">
                {contact}
              </a>
              .
            </p>
          </>
        )}
      </div>
    </main>
  );
}
