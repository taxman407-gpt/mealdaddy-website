import assert from "node:assert/strict";
import { foundingCheckout, foundingPlans, checkPurchase } from "../supabase/functions/_shared/founding-billing.mjs";
import { monthlyUpgradeQuote, unusedMonthlyCredit, stopUpgradedMonthly, reconcileOverlappingRenewal, releaseUnpaidUpgrade } from "../supabase/functions/_shared/monthly-upgrade.mjs";
import { handleFoundingEvent } from "../supabase/functions/_shared/founding-webhook.mjs";

const start = 1900000000, end = start + 30*86400, now = start+15*86400;
const membership={stripe_subscription_id:"sub_old",stripe_customer_id:"cus"};
const user={id:"owner",email:"member@example.test"};
const item={quantity:1,current_period_start:start,current_period_end:end,price:{id:"monthly",currency:"usd",recurring:{interval:"month",interval_count:1}}};
const line={amount:999,pricing:{price_details:{price:"monthly"}},period:{start,end},discount_amounts:[]};
const monthlyInvoice={id:"in_month",currency:"usd",status:"paid",amount_paid:999,lines:{data:[line]},customer:"cus",parent:{subscription_details:{subscription:"sub_old"}}};
const old={id:"sub_old",customer:{id:"cus",balance:0},status:"active",metadata:{user_id:"owner"},items:{data:[item]},latest_invoice:monthlyInvoice};
let refunded=0, canceled=0;
const stripe={
 subscriptions:{retrieve:async()=>old,cancel:async(id,opts)=>{assert.equal(id,old.id);assert.deepEqual(opts,{invoice_now:false,prorate:false});canceled++;old.status="canceled";}},
 invoicePayments:{list:async()=>({data:[{amount_paid:999,payment:{payment_intent:{id:"pi",latest_charge:{id:"charge_month",amount_captured:999,amount_refunded:refunded}}}}]})}
};
const quote=await monthlyUpgradeQuote(stripe,membership,user.id,now);
assert.equal(quote.credit,500);
assert.equal(quote.reuseCustomer,true);
assert.equal(unusedMonthlyCredit(999,start,end,end),0);
assert.equal(unusedMonthlyCredit(999,start,end,start),999);
assert.equal(unusedMonthlyCredit(999,start,end,end+1),0);
await assert.rejects(monthlyUpgradeQuote(stripe,membership,"other",now),/changed/);
await assert.rejects(monthlyUpgradeQuote(stripe,membership,user.id,end-60),/period is ending/);
refunded=400;
assert.equal((await monthlyUpgradeQuote(stripe,membership,user.id,now)).credit,300);
refunded=0;
line.discount_amounts=[{amount:399}];
assert.equal((await monthlyUpgradeQuote(stripe,membership,user.id,now)).credit,300);
line.discount_amounts=[];
old.status="trialing";
assert.equal((await monthlyUpgradeQuote(stripe,membership,user.id,now)).credit,0);
old.status="active";monthlyInvoice.status="open";
await assert.rejects(monthlyUpgradeQuote(stripe,membership,user.id,now),/could not be verified/);
monthlyInvoice.status="paid";assert.equal(canceled,0);

for(const [key,offer] of Object.entries(foundingPlans)) {
 const session=foundingCheckout(key,user,"https://www.mealdaddy.ai",new Date(now*1000),quote);
 assert.equal(session.customer,"cus");assert.equal(session.customer_email,undefined);
 assert.equal(session.line_items[0].price_data.unit_amount,offer.fee-500);
 assert.ok(session.custom_text.submit.message.includes("$5.00"));
 assert.ok(session.custom_text.submit.message.includes(((offer.fee-500)/100).toFixed(2)));
 const saved={checkout_session_id:"cs",user_id:user.id,plan_key:key,kind:"purchase",amount_cents:offer.fee,price_id:offer.price,upgrade_credit_cents:500,upgrade_subscription_id:old.id,upgrade_customer_id:"cus",upgrade_period_end:new Date(end*1000).toISOString(),upgrade_invoice_id:"in_month"};
 const completed={...session,id:"cs",currency:"usd",amount_total:offer.fee-500,payment_status:"paid",subscription:"sub_new",invoice:"in_life"};
 const lines={data:[{quantity:1,price:{id:"inline",type:"one_time",...session.line_items[0].price_data}},{quantity:1,price:{id:offer.annual}}]};
 assert.equal(checkPurchase(completed,saved,lines),offer.fee-500);
 assert.throws(()=>checkPurchase(completed,{...saved,upgrade_credit_cents:499},lines));
 assert.throws(()=>checkPurchase(completed,saved,{data:[{quantity:1,price:{...lines.data[0].price,product:"other"}},lines.data[1]]}));
 const sub={id:"sub_new",customer:"cus",start_date:now,metadata:session.subscription_data.metadata,status:"active"};
 const invoice={id:"in_life",customer:"cus",status:"paid",amount_paid:offer.fee-500,billing_reason:"subscription_create",payment_intent:"pi",status_transitions:{paid_at:now}};
 const writes=[],grants=new Map();
 const q={select(){return this},eq(){return this},single:async()=>({data:saved}),update(v){writes.push(v);return this},then(resolve){resolve({data:null})}};
 const admin={from:()=>q,rpc:async(name,args)=>{grants.set(args.requested_session_id,args.requested_amount_cents);return {data:true}}};
 const api={...stripe,checkout:{sessions:{listLineItems:async()=>lines,retrieve:async()=>({...completed,payment_status:"unpaid"})}},subscriptions:{...stripe.subscriptions,retrieve:async id=>id===old.id?old:sub},invoices:{retrieve:async()=>invoice},paymentIntents:{retrieve:async()=>({latest_charge:{amount_refunded:0}})}};
 const dispatch=(type,data)=>handleFoundingEvent({type,data:{object:data}},admin,api);
 old.status="active"; canceled=0;
 await dispatch("checkout.session.completed",{...completed,payment_status:"unpaid"});
 await dispatch("checkout.session.expired",{...completed,payment_status:"unpaid"});
 assert.equal(canceled,0);assert.equal(grants.size,0);
 await dispatch("checkout.session.completed",completed);
 await dispatch("checkout.session.async_payment_succeeded",completed);
 assert.equal(canceled,1);assert.equal(grants.size,1);assert.equal(grants.get("cs"),offer.fee-500);
 assert.ok(writes.some(x=>x.status==="canceled"));
 await assert.rejects(stopUpgradedMonthly(api,admin,{...saved,upgrade_customer_id:"other"},sub.id),/ownership/);
 const nextInvoice={...monthlyInvoice,id:"next",billing_reason:"subscription_cycle",lines:{data:[{...line,period:{start:end,end:end+30*86400}}]}};
 const refunds=[];
 api.refunds={list:async function*(){yield* refunds},create:async data=>{refunds.push(data)}};
 await reconcileOverlappingRenewal(api,nextInvoice,old,saved,end+15*86400);
 await reconcileOverlappingRenewal(api,nextInvoice,old,saved,end+15*86400);
 assert.equal(refunds.length,1);assert.equal(refunds[0].amount,500);
 await reconcileOverlappingRenewal(api,{...nextInvoice,id:"in_month"},old,saved,now);
 assert.equal(refunds.length,1);
}
console.log("Verified both lifetime upgrades, paid-time credit, trials, discounts, refunds, eligibility, abandoned checkout, retries, exact amounts and overlapping renewals.");

const key="deed0000-5555-4444-9000-abcdefabcdef";
let expired=0;
const lookup={select(){return this},eq(){return this},update(){return this},then(resolve){resolve({data:[{checkout_session_id:"cs"}]})}};
const testAdmin={from(){return lookup}};
const testSession={id:"cs",client_reference_id:"member",payment_status:"unpaid",status:"open",metadata:{upgrade_return_key:key,monthly_upgrade:"sub_old"}};
const returnStripe={checkout:{sessions:{retrieve:async()=>testSession,expire:async()=>{expired++}}}};
await releaseUnpaidUpgrade(returnStripe,testAdmin,"other",key);
assert.equal(expired,0);
await releaseUnpaidUpgrade(returnStripe,testAdmin,"member",key);
assert.equal(expired,1);
testSession.status="complete";
assert.deepEqual(await releaseUnpaidUpgrade(returnStripe,testAdmin,"member",key),{processing:true});
assert.equal(expired,1);
