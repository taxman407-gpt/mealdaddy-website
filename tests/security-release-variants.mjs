import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { transform } from "esbuild";
import { prepareFunction } from "../scripts/prepare-reviewed-function.mjs";

const release = JSON.parse(await readFile(new URL("../supabase/releases/20261211/functions.json", import.meta.url), "utf8"));
for (const [slug, spec] of Object.entries(release)) {
  const original = { slug, version: spec.version, ezbr_sha256: spec.bundle_sha256, verify_jwt: spec.verify_jwt, files: [{ name: spec.entrypoint, content: "// original fixture" }] };
  await assert.rejects(prepareFunction({ ...original, version: original.version + 1 }));
  const candidate = await prepareFunction(original);
  assert.equal(candidate.verify_jwt, slug !== "stripe-webhook");
  for (const file of candidate.files) {
    await transform(file.content, { loader: file.name.endsWith(".ts") ? "ts" : "js", format: "esm" });
  }
  const code = candidate.files.map(f => f.content).join("\n");
  if (slug.includes("estimate-entry")) {
    assert.doesNotMatch(code, /api\.stripe\.com|STRIPE_SECRET_KEY/);
    assert.match(code, /await requireAdultEligibility\(/);
  }
  if (slug.includes("analyze-saved-food")) {
    assert.match(code, /authClient\.storage\.from\("meal-photos"\)\.remove\(\[temporaryScanPath\]\)/);
    assert.doesNotMatch(code, /admin\.storage\.from\("meal-photos"\)/);
  }
  if (slug.includes("recipe-recreation")) {
    assert.doesNotMatch(code, /from\("shared_recipe_templates"\)/);
    const gate = code.includes("await resolveAiConnection") ? code.indexOf("await resolveAiConnection") : code.indexOf('admin.from("subscriptions")');
    assert.ok(gate >= 0 && gate < code.indexOf("const {data:privateHit}"));
  }
}
console.log("Reviewed service variants and deployment version checks passed.");
