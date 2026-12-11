import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";

const raw = readFileSync(new URL("../supabase/functions/stripe-webhook/index.ts", import.meta.url), "utf8");
const compiled = stripTypeScriptTypes(raw.replace(/^import .*;\n/gm, ""), { mode: "strip" });
async function deliver({ mapping = "member", customerOwner = "member", failWrite = false, processed = false, status = "active", type = "checkout.session.completed" } = {}) {
  const calls = [];
  const subscription = { id: "sub_fixture", customer: "cus_fixture", metadata: { user_id: "member" }, status };
  const event = { type, id: "evt_fixture", data: { object: { id: type.startsWith("checkout") ? "cs_fixture" : subscription.id,
    metadata: { user_id: "member" }, client_reference_id: "member", subscription: subscription.id, status: "complete" } } };
  class Stripe {
    static createSubtleCryptoProvider() { return {}; }
    webhooks = { constructEventAsync: async () => event };
    subscriptions = { retrieve: async () => subscription };
  }
  const admin = {
    async rpc(name) {
      calls.push(name);
      if (name === "claim_stripe_webhook_event") return { data: [{ claim_status: processed ? "processed" : "claimed", claim_token: "fixture" }] };
      return { data: true };
    },
    from(table) {
      const row = table === "subscriptions" ? { user_id: customerOwner } : { user_id: mapping };
      const query = {
        select() { return query; }, eq() { return query; },
        async maybeSingle() { return { data: row }; }, async or() { return { data: [row] }; },
        async upsert(values) { calls.push([table, values.user_id, values.status]); return { error: failWrite ? { code: "fixture" } : null }; }
      };
      return query;
    }
  };
  let handle;
  vm.runInNewContext(compiled, {
    Stripe, createClient: () => admin, handleFoundingEvent: async () => false,
    Request, Response, console: { error() {} },
    Deno: { env: { get: () => "fixture" }, serve(fn) { handle = fn; } }
  });
  const response = await handle(new Request("https://fixture.invalid", { method: "POST", headers: { "stripe-signature": "fixture" }, body: "{}" }));
  return { calls, status: response.status };
}
const purchase = await deliver();
assert.equal(purchase.status, 200);
assert.deepEqual(purchase.calls.filter(Array.isArray), [["subscriptions","member","active"],["stripe_checkout_sessions","member","complete"]]);
for (const options of [{ mapping: "inconsistent" }, { customerOwner: "inconsistent" }]) {
  const held = await deliver(options);
  assert.equal(held.status, 500);
  assert.equal(held.calls.filter(Array.isArray).length, 0);
  assert.ok(held.calls.includes("fail_stripe_webhook_event"));
}
const retry = await deliver({ failWrite: true });
assert.ok(retry.calls.includes("fail_stripe_webhook_event"));
assert.ok(!retry.calls.includes("complete_stripe_webhook_event"));
assert.deepEqual((await deliver({ processed: true })).calls, ["claim_stripe_webhook_event"]);
for (const [type, status] of [["customer.subscription.updated","active"],["customer.subscription.deleted","canceled"]]) {
  const change = await deliver({ type, status });
  assert.equal(change.status, 200);
  assert.deepEqual(change.calls.filter(Array.isArray), [["subscriptions","member",status]]);
}
console.log("Account-linked billing, consistent ownership, retry and cancellation checks passed.");
