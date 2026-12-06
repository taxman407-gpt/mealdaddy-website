import { checkPurchase, foundingPlans, purpose, renewalPeriod } from "./founding-billing.mjs";

import { stopUpgradedMonthly, ownedMonthly, reconcileOverlappingRenewal } from "./monthly-upgrade.mjs";

const id = value => typeof value === "string" ? value : value?.id;
const date = seconds => new Date(seconds * 1000).toISOString();
async function checked(query) {
  const {data,error} = await query;
  if (error) throw new Error("Lifetime database operation failed: " + error.code);
  return data;
}
const annual = obj => obj.metadata?.billing_purpose === purpose;
const renewalState = sub => ({
  maintenance_renewal_status:sub.status,
  maintenance_cancel_at_period_end:Boolean(sub.cancel_at_period_end || sub.cancel_at)
});
async function paymentFor(stripe,invoice) {
  let intent = id(invoice.payment_intent);
  if (!intent) {
    const rows = await stripe.invoicePayments.list({invoice:invoice.id,status:"paid",limit:2});
    if (rows.has_more || rows.data.length !== 1) throw new Error("Unrecognized invoice payment");
    intent = id(rows.data[0].payment?.payment_intent);
  }
  if (!intent) throw new Error("Missing invoice payment intent");
  return intent;
}
async function refund(admin,stripe,charge) {
  const intent = id(charge.payment_intent);
  if (!intent || !charge.amount_refunded) return;
  const p = await checked(admin.from("lifetime_payments").select("user_id,kind,amount_cents").eq("payment_intent_id",intent).maybeSingle());
  if (!p) return;
  await checked(admin.rpc("record_lifetime_refund",{requested_payment_intent_id:intent,requested_refunded_cents:charge.amount_refunded}));
  if (p.kind === "purchase" && charge.amount_refunded >= p.amount_cents) {
    const lic = await checked(admin.from("lifetime_licenses").select("maintenance_subscription_id").eq("user_id",p.user_id).single());
    if (!lic.maintenance_subscription_id) throw new Error("Missing refunded subscription association");
    const sub = await stripe.subscriptions.retrieve(lic.maintenance_subscription_id);
    if (!["canceled","incomplete_expired"].includes(sub.status)) await stripe.subscriptions.cancel(sub.id,{prorate:false,invoice_now:false});
  }
}
async function reconcileRefund(admin,stripe,intent) {
  const pi = await stripe.paymentIntents.retrieve(intent,{expand:["latest_charge"]});
  if (pi.latest_charge?.amount_refunded) await refund(admin,stripe,pi.latest_charge);
}
export async function handleFoundingEvent(event,admin,stripe) {
  const obj = event.data.object;
  if (["charge.dispute.created","radar.early_fraud_warning.created"].includes(event.type)) {
    const charge = await stripe.charges.retrieve(id(obj.charge));
    const intent = id(charge.payment_intent);
    if (intent) {
      const purchase = await checked(admin.from("lifetime_payments").select("kind").eq("payment_intent_id",intent).maybeSingle());
      if (purchase) console.warn("Review founding payment in Stripe",event.type,event.id,charge.id);
    }
    return true;
  }
  if (event.type === "charge.refunded") { await refund(admin,stripe,obj); return true; }
  if (event.type.startsWith("checkout.session.") && annual(obj)) {
    if (["checkout.session.expired","checkout.session.async_payment_failed"].includes(event.type)) {
      if (event.type === "checkout.session.async_payment_failed") {
        const current = await stripe.checkout.sessions.retrieve(obj.id);
        if (current.payment_status === "paid") return true;
      }
      await checked(admin.from("stripe_checkout_sessions").update({status:"expired"}).eq("checkout_session_id",obj.id).eq("status","open"));
      if (event.type === "checkout.session.async_payment_failed" && id(obj.subscription)) {
        const sub = await stripe.subscriptions.retrieve(id(obj.subscription));
        if (!["canceled","incomplete_expired"].includes(sub.status)) await stripe.subscriptions.cancel(sub.id,{prorate:false,invoice_now:false});
      }
      return true;
    }
    if (obj.payment_status !== "paid") return true;
    const [quote,lines,sub,invoice] = await Promise.all([
      checked(admin.from("lifetime_checkout_quotes").select("*").eq("checkout_session_id",obj.id).single()),
      stripe.checkout.sessions.listLineItems(obj.id,{limit:3}),
      stripe.subscriptions.retrieve(id(obj.subscription)),stripe.invoices.retrieve(id(obj.invoice))
    ]);
    const paidAmount = checkPurchase(obj,quote,lines);
    if (!annual(sub) || sub.metadata.user_id !== quote.user_id || sub.metadata.lifetime_plan !== quote.plan_key ||
        id(obj.customer) !== id(sub.customer) || id(invoice.customer) !== id(sub.customer) ||
        invoice.status !== "paid" || invoice.amount_paid !== paidAmount || invoice.billing_reason !== "subscription_create") throw new Error("Founding payment identity mismatch");
    const intent = await paymentFor(stripe,invoice);
    await checked(admin.rpc("record_lifetime_payment",{requested_user_id:quote.user_id,requested_session_id:obj.id,requested_payment_intent_id:intent,requested_plan_key:quote.plan_key,requested_kind:"purchase",requested_amount_cents:paidAmount,requested_paid_at:date(sub.start_date)}));
    await checked(admin.from("lifetime_licenses").update({maintenance_subscription_id:sub.id,maintenance_customer_id:id(sub.customer),...renewalState(sub)}).eq("user_id",quote.user_id).eq("plan_key",quote.plan_key));
    const oldMonthly = await stopUpgradedMonthly(stripe,admin,quote,sub.id);
    await checked(admin.from("stripe_checkout_sessions").update({status:"complete",stripe_customer_id:id(sub.customer),stripe_subscription_id:sub.id}).eq("checkout_session_id",obj.id).eq("user_id",quote.user_id));
    if (oldMonthly && Date.parse(quote.upgrade_period_end) <= Date.now()) {
      const since = Math.floor(Date.parse(quote.upgrade_period_end)/1000) - 86400;
      const paidAt = invoice.status_transitions?.paid_at || sub.start_date;
      for await (const bill of stripe.invoices.list({subscription:oldMonthly.id,status:"paid",created:{gte:since},limit:100})) {
        await reconcileOverlappingRenewal(stripe,bill,oldMonthly,quote,paidAt);
      }
    }
    await reconcileRefund(admin,stripe,intent);
    return true;
  }
  if (event.type.startsWith("customer.subscription.") && annual(obj)) {
    const current = await stripe.subscriptions.retrieve(obj.id);
    await checked(admin.from("lifetime_licenses").update(renewalState(current)).eq("maintenance_subscription_id",current.id));
    return true;
  }
  if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
    const sid = id(obj.parent?.subscription_details?.subscription || obj.subscription);
    if (!sid || obj.billing_reason === "subscription_create") return true;
    const sub = await stripe.subscriptions.retrieve(sid);
    if (!annual(sub)) {
      if (event.type !== "invoice.paid" || obj.billing_reason !== "subscription_cycle" || !obj.amount_paid) return true;
      // An overlapping renewal can settle after cancellation, with a separate webhook.
      const quote = await checked(admin.from("lifetime_checkout_quotes").select("*,stripe_checkout_sessions!inner(status)")
        .eq("upgrade_subscription_id",sid).eq("stripe_checkout_sessions.status","complete").maybeSingle());
      if (!quote || !ownedMonthly(sub,quote.user_id,quote.upgrade_customer_id,sid)) return true;
      const checkout = await stripe.checkout.sessions.retrieve(quote.checkout_session_id);
      const original = await stripe.invoices.retrieve(id(checkout.invoice));
      const bill = await stripe.invoices.retrieve(obj.id);
      await reconcileOverlappingRenewal(stripe,bill,sub,quote,original.status_transitions.paid_at);
      return true;
    }
    await checked(admin.from("lifetime_licenses").update(renewalState(sub)).eq("maintenance_subscription_id",sid));
    if (event.type !== "invoice.paid") return true;
    const invoice = await stripe.invoices.retrieve(obj.id);
    const period = renewalPeriod(invoice,foundingPlans[sub.metadata.lifetime_plan]);
    if (!period) return true;
    const intent = await paymentFor(stripe,invoice);
    await checked(admin.rpc("record_founding_renewal",{p_subscription:sid,p_invoice:invoice.id,p_intent:intent,p_amount:invoice.amount_paid,p_paid_at:date(invoice.status_transitions.paid_at),p_start:date(period.start),p_end:date(period.end)}));
    await reconcileRefund(admin,stripe,intent);
    return true;
  }
  return false;
}
