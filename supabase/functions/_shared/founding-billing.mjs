export const purpose = "founding_lifetime_annual_maintenance";
export const includedCoupon = "mealdaddy_founders_36_months";
export const foundingPlans = Object.freeze({
  core: { name: "Standard", product: "prod_UxwKUMNAZWxyy4", price: "price_1UjoZ9CdjvIUVi4GMAGYR26c", fee: 35000, annual: "price_1UjockCdjvIUVi4GjOynufJj", maintenance: 6000 },
  byo: { name: "BYOK", product: "prod_UxwMlrnVJMUgwh", price: "price_1UjoZDCdjvIUVi4GSRPpzBHU", fee: 25000, annual: "price_1UjocqCdjvIUVi4GYAq57yd8", maintenance: 4200 }
});

export function foundingCheckout(plan, user, origin, now = new Date(), upgrade = null) {
  const offer = foundingPlans[plan];
  const metadata = { billing_purpose: purpose, lifetime_plan: plan, user_id: user.id };
  const credit = upgrade?.credit || 0;
  if (!Number.isSafeInteger(credit) || credit < 0 || credit >= offer.fee) throw new Error("Invalid upgrade credit");
  const amount = offer.fee - credit;
  const dollars = cents => (cents/100).toFixed(2);
  const initialItem = credit
    ? {price_data:{currency:"usd",product:offer.product,unit_amount:amount},quantity:1}
    : {price:offer.price,quantity:1};
  const upgradeText = upgrade ? ` Your unused monthly time takes $${dollars(credit)} off the $${dollars(offer.fee)} license price. Your monthly billing ends when payment succeeds.` : "";
  if (upgrade) Object.assign(metadata,{monthly_upgrade:upgrade.subscriptionId,monthly_credit_cents:String(credit)});
  const anniversary = new Date(now);
  anniversary.setUTCFullYear(anniversary.getUTCFullYear() + 3);
  if (anniversary.getUTCMonth() !== now.getUTCMonth()) anniversary.setUTCDate(0);
  const date = anniversary.toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });
  return {
    mode: "subscription", integration_identifier: "mealdaddy_founding_vpjwktma",
    client_reference_id: user.id, ...(upgrade?.reuseCustomer ? {customer:upgrade.customerId} : {customer_email:user.email}),
    metadata, subscription_data: { metadata },
    line_items: [initialItem, { price: offer.annual, quantity: 1 }],
    discounts: [{ coupon: includedCoupon }], adaptive_pricing: { enabled: false },
    payment_method_collection: "always", expires_at: Math.min(Math.floor(now.getTime()/1000) + 3600, upgrade?.periodEnd || Infinity),
    custom_text: { submit: { message: `You authorize $${dollars(amount)} today for ${offer.name} Lifetime.${upgradeText} Your plan includes every improvement we release for it, with no extra upgrade fee while maintenance is current. Three years of maintenance are included. Annual maintenance renews automatically from your third purchase anniversary (approximately ${date}). The current rate is $${offer.maintenance/100} per year. If operating costs rise, the rate may increase. We’ll give you at least 60 days’ notice before a higher rate applies to your renewal. Cancel renewal in Account & Privacy → Manage billing.` } },
    success_url: origin + "/app/app.html?checkout=success&view=enrollment",
    cancel_url: origin + "/app/app.html?checkout=cancelled&view=enrollment"
  };
}

export function checkPurchase(session, quote, lines) {
  const plan = session.metadata?.lifetime_plan;
  const offer = Object.hasOwn(foundingPlans, plan) && foundingPlans[plan];
  const credit = quote?.upgrade_credit_cents ?? 0;
  const amount = (offer?.fee || 0) - credit;
  const purchaseLine = lines.data.find(line => line.price?.id !== offer?.annual);
  const matchesPrice = credit === 0 ? purchaseLine?.price?.id === offer?.price :
    purchaseLine?.price?.type === "one_time" && purchaseLine.price.product === offer?.product &&
    purchaseLine.price.currency === "usd" && purchaseLine.price.unit_amount === amount;
  if (!Number.isSafeInteger(credit) || credit < 0 || amount <= 0 || !matchesPrice ||
      (session.metadata?.monthly_upgrade || null) !== (quote?.upgrade_subscription_id || null) ||
      Number(session.metadata?.monthly_credit_cents || 0) !== credit ||
      !offer || session.metadata?.billing_purpose !== purpose || session.mode !== "subscription" ||
      !quote || quote.kind !== "purchase" || quote.user_id !== session.client_reference_id ||
      quote.user_id !== session.metadata.user_id || quote.plan_key !== plan ||
      quote.price_id !== offer.price || quote.amount_cents !== offer.fee ||
      session.currency !== "usd" || session.amount_total !== amount ||
      lines.has_more || lines.data.length !== 2 ||
      purchaseLine?.quantity !== 1 || !lines.data.some(line => line.quantity === 1 && line.price?.id === offer.annual)) {
    throw new Error("Founding purchase does not match its reserved offer");
  }
  return amount;
}

export function renewalPeriod(invoice, offer) {
  if (invoice.billing_reason !== "subscription_cycle" || invoice.amount_paid === 0) return null;
  const lines = invoice.lines.data;
  const line = lines.find(row => (row.pricing?.price_details?.price || row.price?.id) === offer.annual);
  if (invoice.status !== "paid" || invoice.currency !== "usd" || !line || lines.length !== 1 ||
      line.quantity !== 1 || line.amount !== offer.maintenance || invoice.amount_paid !== offer.maintenance ||
      !line.period?.start || !(line.period.end > line.period.start)) throw new Error("Unexpected maintenance invoice");
  return line.period;
}
