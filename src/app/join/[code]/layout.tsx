import type { Metadata } from "next";
import { SHARE_IMAGE } from "@/lib/share";

// The join page runs in the browser, so what chat apps show for the link is set here.
// The same words for every invite: a link preview must not name the trip to whoever sees the message.
const TITLE = "You're invited to a trip on Travella";
const DESCRIPTION = "Open the link, add your name and help plan it: free days, votes, plans and a shared budget.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION, siteName: "Travella", type: "website", images: [SHARE_IMAGE] },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION, images: [SHARE_IMAGE.url] },
};

export default function InviteLayout({ children }: LayoutProps<"/join/[code]">) {
  return children;
}
