// tests/helpers/mail.ts
// Reads sign-in codes from the local Supabase test inbox (Mailpit).
const BASE = process.env.TRAVELLA_MAIL_URL ?? "http://127.0.0.1:55324";

const query = (email: string) => `query=${encodeURIComponent(`to:${email}`)}`;

export const uniqueEmail = (tag: string) => `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;

/** Delete earlier mail to this address, so the next code read is the new one. */
export async function clearMail(email: string): Promise<void> {
  await fetch(`${BASE}/api/v1/search?${query(email)}`, { method: "DELETE" });
}

/** The 6-digit code in the newest mail to this address. Polls for up to 10 seconds. */
export async function waitForCode(email: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const found = (await (await fetch(`${BASE}/api/v1/search?${query(email)}`)).json()) as { messages?: { ID: string }[] };
    const id = found.messages?.[0]?.ID;
    if (id) {
      const mail = (await (await fetch(`${BASE}/api/v1/message/${id}`)).json()) as { HTML: string };
      const code = mail.HTML.match(/<strong>(\d{6})<\/strong>/)?.[1];
      if (code) return code;
      throw new Error(`Mail to ${email} holds no code: ${mail.HTML.slice(0, 200)}`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`No mail arrived for ${email}`);
}
