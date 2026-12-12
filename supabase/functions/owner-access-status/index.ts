import { resolveOwnerIdentity } from "../_shared/owner-authorization.ts";
import { createClient } from "npm:@supabase/supabase-js@2.54.0";

const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
  "access-control-allow-methods": "POST, OPTIONS"
};

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...corsHeaders,
      "content-type": "application/json; charset=utf-8",
      "cache-control": "private, no-store",
      "vary": "Authorization"
    }
  });
}

/**
 * Read-only navigation eligibility, NOT administrative authorization.
 * Uses only a server-validated identity and trusted owner configuration.
 * Does not bootstrap owners, modify access, return account lists, or bypass MFA.
 * All administrative actions still use requireOwnerAuthorization().
 */
Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ") || !authHeader.slice(7).trim()) {
    return json({ error: "Authentication required." }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  // Use the same server-key source as the existing owner-management function.
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
    (Deno.env.get("SUPABASE_SECRET_KEYS") ?? "").split(",").map((value) => value.trim()).find(Boolean);
  if (!supabaseUrl || !serviceKey) {
    return json({ error: "Owner access could not be checked." }, 503);
  }

  try {
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { data, error: authError } = await admin.auth.getUser(authHeader.slice(7));
    const user = data?.user;
    if (authError || !user) return json({ error: "Authentication required." }, 401);

    const identity = await resolveOwnerIdentity(admin, user);
    return json({ ok: true, isOwner: identity !== "none" });
  } catch {
    return json({ error: "Owner access could not be checked." }, 503);
  }
});
