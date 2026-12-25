import type { MetadataRoute } from "next";

// Installable shell only: no service worker, so nothing works offline.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Travella",
    short_name: "Travella",
    description: "Plan group trips together: free days, votes, plans and a shared budget.",
    start_url: "/trips",
    scope: "/",
    display: "standalone",
    background_color: "#f2f5f8",
    theme_color: "#1a39a3",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
