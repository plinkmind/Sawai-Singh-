// GENERATED from supabase/functions/_shared/email.ts by npm run sync:shared. Do not edit here.
// Which Brevo key sends this organisation's email.
// A client can save their own key (Settings → Bot knowledge → Email): their mail then goes through
// their own Brevo account, from their own verified sender and domain. Without one, the server's
// BREVO_API_KEY secret is used (the sender address must then be verified in that Brevo account).
// deno-lint-ignore-file no-explicit-any
import { orgScratch } from "./tenant.ts";

export async function emailKey(db: any): Promise<string> {
  const box = orgScratch<{ key?: string }>("email-key", () => ({}));
  if (box.key === undefined) {
    const { data } = await db.from("app_secrets").select("secret").eq("name", "brevo_key").maybeSingle();
    box.key = String(data?.secret ?? "").trim() || (Deno.env.get("BREVO_API_KEY") ?? "");
  }
  return box.key;
}
