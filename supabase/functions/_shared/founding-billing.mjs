export const purpose = "founding_lifetime_annual_maintenance";
export const includedCoupon = "mealdaddy_founders_36_months";
export const foundingPlans = Object.freeze({
  core: { name: "Standard", price: "price_1UjoZ9CdjvIUVi4GMAGYR26c", fee: 35000, annual: "price_1UjockCdjvIUVi4GjOynufJj", maintenance: 6000 },
  byo: { name: "BYOK", price: "price_1UjoZDCdjvIUVi4GSRPpzBHU", fee: 25000, annual: "price_1UjocqCdjvIUVi4GYAq57yd8", maintenance: 4200 }
});

export function foundingCheckout(plan, user, origin, now = new Date()) {
  const offer = foundingPlans[plan];
  const metadata = { billing_purpose: purpose, lifetime_plan: plan, user_id: user.id };
  const anniversary = new Date(now);
  anniversary.setUTCFullYear(anniversary.getUTCFullYear() + 3);
  if (anniversary.getUTCMonth() !== now.getUTCMonth()) anniversary.setUTCDate(0);
  const date = anniversary.toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });
  return {
    mode: "subscription", integration_identifier: "mealdaddy_founding_vpjwktma",
    client_reference_id: user.id, customer_email: user.email,
    metadata, subscription_data: { metadata },
    line_items: [{ price: offer.price, quantity: 1 }, { price: offer.annual, quantity: 1 }],
    discounts: [{ coupon: includedCoupon }], adaptive_pricing: { enabled: false },
    payment_method_collection: "always", expires_at: Math.floor(now.getTime()/1000) + 3600,
    custom_text: { submit: { message: `By subscribing, you authorize $${offer.fee/100} for ${offer.name} Lifetime today and $${offer.maintenance/100} annually beginning on your third purchase anniversary (approximately ${date}). Cancel automatic maintenance anytime in Account & Privacy → Manage billing.` } },
    success_url: origin + "/app/app.html?checkout=success&view=enrollment",
    cancel_url: origin + "/app/app.html?checkout=cancelled&view=enrollment"
  };
}

export function checkPurchase(session, quote, lines) {
  const plan = session.metadata?.lifetime_plan;
  const offer = Object.hasOwn(foundingPlans, plan) && foundingPlans[plan];
  if (!offer || session.metadata?.billing_purpose !== purpose || session.mode !== "subscription" ||
      !quote || quote.kind !== "purchase" || quote.user_id !== session.client_reference_id ||
      quote.user_id !== session.metadata.user_id || quote.plan_key !== plan ||
      quote.price_id !== offer.price || quote.amount_cents !== offer.fee ||
      session.currency !== "usd" || session.amount_total !== offer.fee ||
      lines.has_more || lines.data.length !== 2 ||
      ![offer.price, offer.annual].every(id => lines.data.some(line => line.quantity === 1 && line.price?.id === id))) {
    throw new Error("Founding purchase does not match its reserved offer");
  }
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
