// GENERATED from supabase/functions/_shared/email.ts by npm run sync:shared. Do not edit here.
// Which Brevo key sends this organisation's email.
// Each company saves its own key (Settings → Bot knowledge → Email): their mail goes through their
// own Brevo account, from their own verified sender and domain. The server's BREVO_API_KEY secret
// only serves the owner's own company (the original organisation): customers never spend it.
// deno-lint-ignore-file no-explicit-any
import { currentOrgId, orgScratch } from "./tenant.ts";

export async function emailKey(db: any): Promise<string> {
  const box = orgScratch<{ key?: string }>("email-key", () => ({}));
  if (box.key === undefined) {
    const { data } = await db.from("app_secrets").select("secret").eq("name", "brevo_key").maybeSingle();
    const own = String(data?.secret ?? "").trim();
    box.key = own || ((await isOwnersCompany(db)) ? (Deno.env.get("BREVO_API_KEY") ?? "") : "");
  }
  return box.key;
}

// The original organisation, or no organisation at all (an install from before organisations).
async function isOwnersCompany(db: any): Promise<boolean> {
  const id = currentOrgId();
  if (!id) return true;
  const { data } = await db.from("organizations").select("is_default").eq("id", id).maybeSingle();
  return data?.is_default === true;
}
