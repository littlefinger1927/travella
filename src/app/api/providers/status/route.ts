import { configuredStatus, serverEnv } from "@/lib/providers";

// Which partners are connected, by name only. Never a key, never a hint of a key.
export async function GET(request: Request) {
  void request.url; // reading the request keeps this handler dynamic under cacheComponents
  return new Response(JSON.stringify(configuredStatus(serverEnv())), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
