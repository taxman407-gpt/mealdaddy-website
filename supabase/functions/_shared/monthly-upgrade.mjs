// The membership, invoice and credit all come from Stripe and the authenticated account.
const objectId = value => typeof value === "string" ? value : value?.id;
export class UpgradeUnavailable extends Error {}

export function unusedMonthlyCredit(paidCents, start, end, now) {
  if (![paidCents,start,end,now].every(Number.isSafeInteger) || paidCents < 0 || end <= start) {
    throw new Error("Invalid monthly billing period");
  }
  const remaining = Math.max(0, Math.min(end - start, end - now));
  return Math.round(paidCents * remaining / (end - start));
}

export function ownedMonthly(subscription, userId, customerId, subscriptionId) {
  const items = subscription.items?.data || [];
  const price = items[0]?.price;
  return subscription.id === subscriptionId && objectId(subscription.customer) === customerId &&
    (!subscription.metadata?.user_id || subscription.metadata.user_id === userId) &&
    !subscription.metadata?.billing_purpose && items.length === 1 && items[0].quantity === 1 &&
    price?.currency === "usd" && price.recurring?.interval === "month" && price.recurring.interval_count === 1;
}

export async function paidMonthlyValue(stripe, invoice, subscription, item, start, end) {
  const lines = invoice.lines?.data || [];
  const match = lines.filter(row => (row.pricing?.price_details?.price || row.price?.id) === item.price.id &&
    row.period?.start === start && row.period?.end === end &&
    !(row.parent?.subscription_item_details?.proration || row.proration));
  if (invoice.status !== "paid" || invoice.currency !== "usd" || invoice.lines.has_more || match.length !== 1 ||
      objectId(invoice.parent?.subscription_details?.subscription || invoice.subscription) !== subscription.id ||
      objectId(invoice.customer) !== objectId(subscription.customer)) throw new UpgradeUnavailable("Your latest paid billing period could not be verified. Please check Manage billing.");
  const line = match[0];
  const netLine = line.amount - (line.discount_amounts || []).reduce((n,d)=>n+d.amount,0);
  if (invoice.amount_paid === 0 || netLine <= 0) return 0;
  const payments = await stripe.invoicePayments.list({invoice:invoice.id,status:"paid",limit:100,expand:["data.payment.payment_intent.latest_charge"]});
  if (payments.has_more) throw new UpgradeUnavailable("Your monthly payment history needs review before we can quote a credit.");
  let retained = 0;
  for (const payment of payments.data) {
    const charge = payment.payment?.payment_intent?.latest_charge;
    if (!charge || typeof charge !== "object" || charge.disputed) throw new UpgradeUnavailable("Your monthly payment needs review before we can quote a credit.");
    retained += Math.min(payment.amount_paid, Math.max(0,charge.amount_captured - charge.amount_refunded));
  }
  return Math.max(0,Math.min(netLine,retained,invoice.amount_paid - (invoice.post_payment_credit_notes_amount || 0)));
}

export async function monthlyUpgradeQuote(stripe, membership, userId, now) {
  const sub = await stripe.subscriptions.retrieve(membership.stripe_subscription_id,{expand:["latest_invoice","customer"]});
  if (!ownedMonthly(sub,userId,membership.stripe_customer_id,membership.stripe_subscription_id) ||
      !["active","trialing"].includes(sub.status) || sub.pending_update) {
    throw new UpgradeUnavailable("Your monthly billing details changed. Please review Manage billing and try again.");
  }
  const item = sub.items.data[0];
  const end = item.current_period_end || sub.current_period_end;
  const start = item.current_period_start || sub.current_period_start;
  // Checkout requires at least 30 minutes. Never issue a quote that crosses a renewal.
  if (!Number.isSafeInteger(end) || end - now < 32*60) throw new UpgradeUnavailable("Your monthly billing period is ending. Please reopen the upgrade after Stripe updates your membership.");
  const invoice = sub.latest_invoice;
  const paid = sub.status === "trialing" ? 0 : await paidMonthlyValue(stripe,invoice,sub,item,start,end);
  return {
    subscriptionId:sub.id, customerId:membership.stripe_customer_id, invoiceId:invoice?.id || null,
    periodEnd:end, credit:unusedMonthlyCredit(paid,start,end,now),
    // An unrelated customer balance must not silently change this purchase amount.
    reuseCustomer:sub.customer?.balance === 0 && !Object.values(sub.customer?.invoice_credit_balance || {}).some(Boolean)
  };
}

export async function stopUpgradedMonthly(stripe, admin, quote, lifetimeSubscriptionId) {
  const monthlyId = quote.upgrade_subscription_id;
  if (!monthlyId) return;
  const sub = await stripe.subscriptions.retrieve(monthlyId);
  if (sub.id === lifetimeSubscriptionId || !ownedMonthly(sub,quote.user_id,quote.upgrade_customer_id,monthlyId)) {
    throw new Error("Monthly upgrade ownership mismatch");
  }
  if (!["canceled","incomplete_expired"].includes(sub.status)) {
    try {
      await stripe.subscriptions.cancel(monthlyId,{invoice_now:false,prorate:false});
    } catch (error) {
      if ((await stripe.subscriptions.retrieve(monthlyId)).status !== "canceled") throw error;
    }
  }
  const {error} = await admin.from("subscriptions").update({status:"canceled",cancel_at_period_end:false,updated_at:new Date().toISOString()})
    .eq("user_id",quote.user_id).eq("stripe_subscription_id",monthlyId);
  if (error) throw new Error("Monthly cancellation could not be recorded");
  return sub;
}

// A delayed payment or webhook can cross the monthly renewal even when the quote
// expires before it. Return only overlapping time on that separate renewal.
export async function reconcileOverlappingRenewal(stripe, invoice, monthly, quote, lifetimePaidAt) {
  const quotedThrough = Date.parse(quote.upgrade_period_end) / 1000;
  if (!Number.isFinite(quotedThrough) || invoice.id === quote.upgrade_invoice_id ||
      invoice.billing_reason !== "subscription_cycle" || invoice.status !== "paid" || !invoice.amount_paid) return;
  const item = monthly.items.data[0];
  const line = invoice.lines?.data?.find(l => (l.pricing?.price_details?.price || l.price?.id) === item.price.id && l.period?.start >= quotedThrough);
  if (!line || line.period.end <= lifetimePaidAt) return;
  const payments = await stripe.invoicePayments.list({invoice:invoice.id,status:"paid",limit:2,expand:["data.payment.payment_intent.latest_charge"]});
  const charge = payments.data[0]?.payment?.payment_intent?.latest_charge;
  if (payments.has_more || payments.data.length !== 1 || !charge?.id) throw new Error("Overlapping monthly payment requires reconciliation");
  for await (const prior of stripe.refunds.list({charge:charge.id,limit:100})) {
    if (prior.metadata?.founding_upgrade_session === quote.checkout_session_id && prior.status !== "failed" && prior.status !== "canceled") return;
  }
  const paid = await paidMonthlyValue(stripe,invoice,monthly,item,line.period.start,line.period.end);
  const amount = unusedMonthlyCredit(paid,line.period.start,line.period.end,lifetimePaidAt);
  if (amount > 0) await stripe.refunds.create({charge:charge.id,amount,metadata:{founding_upgrade_session:quote.checkout_session_id,monthly_invoice:invoice.id}},
    {idempotencyKey:"founding-overlap-"+invoice.id+"-"+quote.checkout_session_id});
}

export async function releaseUnpaidUpgrade(stripe, admin, userId, returnKey) {
  if (typeof returnKey !== "string" || !/^[a-f0-9-]{36}$/i.test(returnKey)) throw new UpgradeUnavailable("This checkout return link is invalid.");
  const {data:rows,error} = await admin.from("stripe_checkout_sessions").select("checkout_session_id").eq("user_id",userId).eq("is_founding",true).eq("status","open");
  if (error) throw error;
  for (const row of rows || []) {
    const checkout = await stripe.checkout.sessions.retrieve(row.checkout_session_id);
    if (checkout.client_reference_id !== userId || checkout.metadata?.upgrade_return_key !== returnKey || !checkout.metadata?.monthly_upgrade) continue;
    if (checkout.status === "complete" || checkout.payment_status === "paid") return {processing:true};
    if (checkout.status === "open") {
      try {
        await stripe.checkout.sessions.expire(checkout.id);
      } catch (failure) {
        const latest = await stripe.checkout.sessions.retrieve(checkout.id);
        if (latest.status === "complete") return {processing:true};
        if (latest.status !== "expired") throw failure;
      }
    }
    const {error:writeError} = await admin.from("stripe_checkout_sessions").update({status:"expired",updated_at:new Date().toISOString()})
      .eq("checkout_session_id",checkout.id).eq("user_id",userId).eq("status","open");
    if (writeError) throw writeError;
  }
  return {released:true};
}
