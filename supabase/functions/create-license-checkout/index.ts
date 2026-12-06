import Stripe from "npm:stripe@23.2.0";
import { createClient } from "npm:@supabase/supabase-js@2.54.0";
import { requireAdultEligibility } from "../_shared/adult-eligibility.mjs";
import { requireConditionalMfa } from "../_shared/conditional-mfa.ts";
import { foundingCheckout, foundingPlans } from "../_shared/founding-billing.mjs";

import { monthlyUpgradeQuote, releaseUnpaidUpgrade, UpgradeUnavailable } from "../_shared/monthly-upgrade.mjs";

const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, x-client-info, apikey, content-type", "access-control-allow-methods": "GET, POST, OPTIONS", "content-type": "application/json", "cache-control": "no-store" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers});

Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response(null, {status:204, headers});
  if (!["POST","GET"].includes(request.method)) return json({error:"Method not allowed."},405);
  const url = Deno.env.get("SUPABASE_URL") || "";
  const secret = Deno.env.get("STRIPE_SECRET_KEY") || "";
  if (!url.startsWith("https://egbieqvbwniaxgqjzqkp.") || !/^(sk|rk)_live_/.test(secret)) return json({error:"Live enrollment is unavailable."},503);
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  try {
    const {data:pool,error:poolError} = await admin.rpc("founding_license_availability");
    if (poolError || pool?.scope !== "shared") return json({error:"Availability could not be checked."},503);
    if (request.method === "GET") return json({capacity:pool.capacity,remaining:pool.remaining,soldOut:pool.soldOut});
    const token = request.headers.get("authorization") || "";
    if (!token.startsWith("Bearer ")) return json({error:"Sign in to enroll."},401);
    const {data:{user},error:authError} = await admin.auth.getUser(token.slice(7));
    if (authError || !user) return json({error:"Sign in to enroll."},401);
    const mfa = await requireConditionalMfa(admin,user.id,token);
    if (!mfa.ok) return json({error:mfa.error},mfa.status);
    const adult = await requireAdultEligibility(admin,user.id);
    if (!adult.ok) return json({error:adult.error},adult.status);
    const input = await request.json().catch(()=>null);
    if (input?.action === "cancelUpgrade") {
      return json(await releaseUnpaidUpgrade(new Stripe(secret),admin,user.id,input.returnKey));
    }
    const plan = input?.plan === "core_lifetime" ? "core" : input?.plan === "byo_lifetime" ? "byo" : null;
    if (!plan) return json({error:"Choose a founding lifetime plan."},400);
    if (plan === "byo" && Deno.env.get("ENABLE_LIVE_BYOK") !== "true") return json({error:"BYOK enrollment is unavailable."},503);
    const [license, sub, grant, sessions] = await Promise.all([
      admin.from("lifetime_licenses").select("status").eq("user_id",user.id).maybeSingle(),
      admin.from("subscriptions").select("status,stripe_subscription_id,stripe_customer_id").eq("user_id",user.id).maybeSingle(),
      admin.from("complimentary_access_grants").select("status").eq("user_id",user.id).maybeSingle(),
      admin.from("stripe_checkout_sessions").select("checkout_session_id").eq("user_id",user.id).eq("status","open")
    ]);
    if ([license,sub,grant,sessions].some(result=>result.error)) throw new Error("Membership lookup failed");
    const monthly = ["active","trialing"].includes(sub.data?.status);
    if (license.data || (!monthly && grant.data?.status === "active") || ["incomplete","paused","unpaid","past_due"].includes(sub.data?.status)) {
      return json({error:"You already have a membership. Review it in Account & Privacy before purchasing a lifetime plan."},409);
    }
    if (pool.soldOut) return json({error:"Both founding plans are sold out."},409);
    const stripe = new Stripe(secret);
    for (const row of sessions.data || []) {
      const prior = await stripe.checkout.sessions.retrieve(row.checkout_session_id);
      if (prior.status === "expired") {
        const {error} = await admin.from("stripe_checkout_sessions").update({status:"expired"}).eq("checkout_session_id",prior.id).eq("status","open");
        if (error) throw error;
        continue;
      }
      if (prior.status === "complete") return json({error:"Your previous checkout is processing. Please check your membership shortly."},409);
      if (prior.metadata?.lifetime_plan === plan && prior.url) {
        const {data:quote,error} = await admin.from("lifetime_checkout_quotes").select("user_id").eq("checkout_session_id",prior.id).eq("user_id",user.id).maybeSingle();
        if (error) throw error;
        if (quote) return json({url:prior.url});
      }
      return json({error:"Another checkout is open. Complete that checkout or wait for its reservation to expire."},409);
    }
    const origin = request.headers.get("origin") === "https://mealdaddy.ai" ? "https://mealdaddy.ai" : "https://www.mealdaddy.ai";
    const now = new Date();
    const upgrade = monthly ? await monthlyUpgradeQuote(stripe,sub.data,user.id,Math.floor(now.getTime()/1000)) : null;
    const checkout = foundingCheckout(plan,user,origin,now,upgrade);
    if (upgrade) {
      const returnKey = crypto.randomUUID();
      checkout.metadata.upgrade_return_key = returnKey;
      checkout.cancel_url += "&upgradeReturn=" + returnKey;
    }
    const session = await stripe.checkout.sessions.create(checkout);
    try {
      const {error:tracking} = await admin.from("stripe_checkout_sessions").insert({checkout_session_id:session.id,user_id:user.id,status:"open",is_founding:true});
      if (tracking) throw tracking;
      const {error} = await admin.from("lifetime_checkout_quotes").insert({checkout_session_id:session.id,user_id:user.id,plan_key:plan,kind:"purchase",price_id:foundingPlans[plan].price,amount_cents:foundingPlans[plan].fee,
        ...(upgrade ? {
          upgrade_subscription_id:upgrade.subscriptionId,upgrade_customer_id:upgrade.customerId,
          upgrade_invoice_id:upgrade.invoiceId,upgrade_period_end:new Date(upgrade.periodEnd*1000).toISOString(),upgrade_credit_cents:upgrade.credit
        } : {})});
      if (error) throw error;
    } catch (error) {
      await stripe.checkout.sessions.expire(session.id);
      await admin.from("stripe_checkout_sessions").update({status:"expired"}).eq("checkout_session_id",session.id).eq("status","open");
      if (/FOUNDING|ALREADY_RESERVED/.test(String(error?.message))) return json({error:"The remaining places are reserved or another checkout is already open. Please try again later."},409);
      throw error;
    }
    return json({url:session.url});
  } catch (error) {
    if (error instanceof UpgradeUnavailable) return json({error:error.message},409);
    console.error("Founding checkout",error?.code || error?.type || "service error");
    return json({error:"Lifetime checkout could not be opened. Please try again."},502);
  }
});
