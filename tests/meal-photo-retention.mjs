import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deleteMealEntry } from "../app/meal-entry-deletion.js";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const originals = estimate => [...new Set([estimate.photo_path, ...(estimate.photo_paths || [])].filter(Boolean))];
function fixture(estimate, options = {}) {
  const events = [];
  const client = {
    storage: { from(bucket) {
      assert.equal(bucket, "meal-photos");
      return { async remove(paths) {
        events.push(["remove", paths]);
        return { error: options.storageError };
      } };
    } },
    from(table) {
      assert.equal(table, "ledger_entries");
      let deleting = false;
      const conditions = [];
      const query = {
        select() { return query; },
        delete() { deleting = true; return query; },
        eq(key, value) { conditions.push([key, value]); return query; },
        is(key, value) { conditions.push([key, value]); return query; },
        async maybeSingle() {
          assert.deepEqual(conditions.slice(0, 2), [["id", "meal"], ["user_id", "member"]]);
          events.push([deleting ? "delete" : "read", conditions]);
          return deleting
            ? { data: options.changed ? null : { id: "meal" } }
            : { data: { nutrition_estimate: estimate } };
        }
      };
      return query;
    }
  };
  return { events, run: () => deleteMealEntry(client, "member", "meal", originals) };
}
const estimate = { photo_path: "member/one", photo_paths: ["member/one", "member/two"], after_photo_path: "member/after" };
const normal = fixture(estimate);
await normal.run();
assert.deepEqual(normal.events.map(([type]) => type), ["read", "remove", "delete"]);
assert.deepEqual(normal.events[1][1], ["member/one", "member/two", "member/after"]);
assert.deepEqual(normal.events[2][1].at(-2), ["nutrition_estimate->photo_paths", JSON.stringify(estimate.photo_paths)]);
const unavailable = fixture(estimate, { storageError: Error("temporary") });
await assert.rejects(unavailable.run(), /try Delete entry again/);
assert.deepEqual(unavailable.events.map(([type]) => type), ["read", "remove"]);
await assert.rejects(fixture(estimate, { changed: true }).run(), /changed on another device/);
const text = fixture(null);
await text.run();
assert.deepEqual(text.events.map(([type]) => type), ["read", "delete"]);
const scan = read("supabase/functions/analyze-saved-food/index.ts");
assert.match(scan, /temporaryScanPath = !textOnly && validScan \? photoPath : null/);
assert.match(scan, /authClient\.storage\.from\("meal-photos"\)\.remove\(\[temporaryScanPath\]\)/);
assert.doesNotMatch(scan, /admin\.storage/);
const estimator = read("supabase/functions/estimate-entry/index.ts");
assert.doesNotMatch(estimator, /STRIPE_SECRET_KEY|api\.stripe\.com/);
assert.match(estimator, /if \(membershipError\) return json/);
const checkout = read("supabase/functions/create-checkout/index.ts");
assert.ok(checkout.indexOf("await requireAdultEligibility") > 0 && checkout.indexOf("await requireAdultEligibility") < checkout.indexOf("checkout.sessions.create"));
console.log("Private meal photos, retryable deletion and enrollment checks passed.");
