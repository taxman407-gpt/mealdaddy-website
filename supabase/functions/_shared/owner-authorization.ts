import type { SupabaseClient, User } from "npm:@supabase/supabase-js@2.54.0";

type OwnerUser = Pick<User, "id" | "email" | "email_confirmed_at">;

export type OwnerAuthorizationResult =
  | { ok: true }
  | { ok: false; status: 403 | 500; error: string };

function configuredValues(variable: string) {
  return (Deno.env.get(variable) ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function normalizeEmail(value: unknown) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function jwtIdentity(authHeader: string) {
  try {
    const encoded = authHeader.slice("Bearer ".length).split(".")[1] ?? "";
    const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const payload = JSON.parse(atob(padded));
    return {
      aal: payload.aal === "aal2" ? "aal2" : "aal1",
      subject: typeof payload.sub === "string" ? payload.sub : ""
    };
  } catch {
    return { aal: "aal1", subject: "" };
  }
}

function denied(error: string): OwnerAuthorizationResult {
  return { ok: false, status: 403, error };
}

function unavailable(): OwnerAuthorizationResult {
  return {
    ok: false,
    status: 500,
    error: "Owner access could not be verified. Please try again."
  };
}

/** Resolve the same designated identity for UI visibility and privileged actions. */
export async function resolveOwnerIdentity(admin: SupabaseClient, user: OwnerUser): Promise<"registered" | "bootstrap" | "none"> {
  const { data: owners, error } = await admin.from("owner_accounts").select("user_id").limit(2);
  if (error || !Array.isArray(owners)) throw new Error("Owner registry unavailable.");
  const ids = [...new Set(configuredValues("MEALDADDY_ADMIN_USER_IDS").map(value => value.toLowerCase()))];
  if (owners.length) {
    const matchesRegistry = owners.length === 1 && owners[0].user_id === user.id;
    const consistent = ids.length === 0 || (ids.length === 1 && ids[0] === user.id);
    return matchesRegistry && consistent ? "registered" : "none";
  }
  if (ids.length) return ids.length === 1 && ids[0] === user.id ? "bootstrap" : "none";
  const emails = [...new Set(configuredValues("FEEDBACK_ADMIN_EMAILS").map(normalizeEmail))];
  const verifiedEmail = user.email_confirmed_at ? normalizeEmail(user.email) : "";
  return verifiedEmail && emails.length === 1 && emails[0] === verifiedEmail ? "bootstrap" : "none";
}

/**
 * Call only after auth.getUser() has validated this same bearer token and user.
 * Every owner path requires an aal2 session backed by a currently verified
 * phone or TOTP factor before configured IDs, registry membership, or the
 * one-time legacy-email bootstrap are considered.
 */
export async function requireOwnerAuthorization(
  admin: SupabaseClient,
  user: OwnerUser,
  authHeader: string
): Promise<OwnerAuthorizationResult> {
  const jwt = jwtIdentity(authHeader);
  if (jwt.aal !== "aal2" || jwt.subject !== user.id) {
    return denied("Owner multi-factor authentication is required.");
  }

  let factorResult: Awaited<ReturnType<typeof admin.auth.admin.mfa.listFactors>>;
  try {
    factorResult = await admin.auth.admin.mfa.listFactors({ userId: user.id });
  } catch {
    return unavailable();
  }

  if (factorResult.error || !Array.isArray(factorResult.data?.factors)) {
    return unavailable();
  }

  const hasLiveVerifiedFactor = factorResult.data.factors.some((factor) =>
    factor.status === "verified" &&
    (factor.factor_type === "totp" || factor.factor_type === "phone")
  );
  if (!hasLiveVerifiedFactor) {
    return denied("A current owner authenticator is required.");
  }

  let identity;
  try {
    identity = await resolveOwnerIdentity(admin, user);
  } catch {
    return unavailable();
  }
  if (identity === "registered") return { ok: true };
  if (identity !== "bootstrap") return denied("This account is not authorized to use owner tools.");

  let bootstrapResult;
  try {
    bootstrapResult = await admin.rpc("bootstrap_owner_account", {
      requested_user_id: user.id
    });
  } catch {
    return unavailable();
  }
  if (bootstrapResult.error) return unavailable();
  if (bootstrapResult.data === true) return { ok: true };

  return denied("This account is not authorized to use owner tools.");
}
