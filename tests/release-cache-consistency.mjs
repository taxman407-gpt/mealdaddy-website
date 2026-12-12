import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const serviceWorker = read("app/service-worker.js");
const shellMatch = serviceWorker.match(/const SHELL = (\[[^;]+\]);/);
assert.ok(shellMatch, "The service-worker shell manifest must be readable.");
const shell = JSON.parse(shellMatch[1]);

assert.match(serviceWorker, /mealdaddy-shell-release-20261212-19/);
assert.match(read("worker.js"), /const release = "20261204-product-1"/);

for (const page of ["app/index.html", "app/auth.html", "app/app.html", "app/account.html", "app/setup.html"]) {
  const html = read(page);
  const stylesheet = html.match(/href="(\.\/styles\.css\?v=[^"]+)"/)?.[1];
  assert.equal(stylesheet, "./styles.css?v=20261206-contrast-2", `${page} must use the current base stylesheet.`);
}

for (const [page, expectedScript] of [
  ["app/auth.html", "./auth.js?v=20261211-entry-2"],
  ["app/app.html", "./app.js?v=20261212-restaurant-photo-1"],
  ["app/account.html", "./account.js?v=20261211-privacy-1"],
  ["app/setup.html", "./setup.js?v=20261211-phone-shortcut-2"]
]) {
  const html = read(page);
  assert.ok(html.includes(expectedScript), `${page} must reference ${expectedScript}.`);
  assert.ok(shell.includes(expectedScript), `The service worker must cache ${expectedScript}.`);
}

assert.ok(read("app/auth.html").includes("./account-entry.css?v=20261211-1"));

for (const asset of [
  "./account-entry.css?v=20261211-1",
  "./styles.css?v=20261206-contrast-2",
  "./saved-foods.js?v=20261204-release-1",
  "./restaurant-plan.js?v=20261206-menu-1",
  "./private-image.js?v=20261004-1",
  "./supabase-client.js?v=20261204-release-1",
  "./entry-reliability.js?v=20261204-release-1",
  "./entry-reliability.css?v=20261016-1",
  "./account-owner-tools.js?v=20261008-1"
]) {
  assert.ok(shell.includes(asset), `The service worker must cache ${asset}.`);
  assert.ok(read(`app/${asset.slice(2).split("?")[0]}`).length, `The cached asset ${asset} must exist.`);
}

for (const staleVersion of [
  "mealdaddy-shell-v95",
  "mealdaddy-shell-v96",
  "styles.css?v=20261004-20",
  "auth.js?v=20260813-5",
  "app.js?v=20261004-29",
  "account.js?v=20261004-6",
  "account.js?v=20261004-7",
  "saved-foods.js?v=20261004-10",
  "restaurant-plan.js?v=20260813-4",
  "supabase-client.js?v=20260930-3"
]) {
  assert.ok(!serviceWorker.includes(staleVersion), `The service worker still contains stale ${staleVersion}.`);
}

assert.match(read("app/supabase-client.js"), /entry-reliability\.js\?v=20261204-release-1/);
const feedbackImport = read("app/supabase-client.js").match(/from "(\.\/entry-reliability\.js\?v=[^"]+)"/)?.[1];
assert.ok(feedbackImport);
assert.ok(read("app/app.js").includes(`from "${feedbackImport}"`), "Saved-result reports and request feedback must share one module instance.");
assert.match(read("app/entry-reliability.js"), /entry-reliability\.css\?v=20261016-1/);
console.log("Release cache-consistency checks passed.");
