import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { localDateValue } from "../app/entry-date.js";

const source = readFileSync(new URL("../app/app.js", import.meta.url), "utf8");
const functionSource = (name) => {
  const match = source.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}\\n`, "m"));
  assert.ok(match, `Missing runtime function ${name}`);
  return match[0];
};
const nutrients = { calories: 210, protein_g: 12, carbs_g: 18, net_carbs_g: 15, fat_g: 10, fiber_g: 3 };
const owner = "synthetic-account";
const oldDate = new Date(Date.now() - 35 * 86400000).toISOString();
const oldEntry = { id: "older-pending", user_id: owner, kind: "meal", status: "pending_estimate", description: "Synthetic saved meal", occurred_at: oldDate, nutrition_estimate: {} };
const newState = () => ({
  membershipPlan: "byo", entries: [], recentEntries: [], pendingEntries: [], pendingEstimateCount: 0,
  pendingEstimateOffset: 0, pendingRecoveryBusy: false, estimatingEntryIds: new Set(), estimateFailures: new Map()
});
function runtime(names, context = {}) {
  const scope = { console, Date, Set, Map, Number, Intl, Promise, ...context };
  vm.createContext(scope);
  vm.runInContext(names.map(functionSource).join("\n"), scope);
  return scope;
}

// Execute the actual Quick Log listener with a missing selected connection.
// No ledger write, upload, request identity reset, or draft removal is permitted.
async function quickLog({ kind = "meal", hasConnection = false, photo = true, overlap = false, draftFailure = false, ledgerFailure = false, persisted = true, duplicate = false } = {}) {
  const counters = { insert: 0, upload: 0, provider: 0, draftSave: 0, draftRemove: 0, preflight: 0 };
  const originalPhoto = photo ? { type: "image/jpeg", size: 25, name: "synthetic.jpg" } : null;
  const input = { value: kind === "hydration" ? "16 oz plain water" : "Synthetic meal description" };
  const elements = new Map([
    ["#quick-entry", input], ["#meal-label", { value: kind === "hydration" ? "Hydration" : "Lunch" }],
    ["#photo-input", { value: photo ? "selected-photo" : "" }],
    ["#log-entry", { disabled: false }], ["#log-favorite-entry", { disabled: false }],
    ["#estimate-membership-prompt", { hidden: false }]
  ]);
  let listener;
  const form = {
    mealPhotoFiles: originalPhoto ? [originalPhoto] : [],
    addEventListener(type, fn) { assert.equal(type, "submit"); listener = fn; },
    append(node) { elements.set(`#${node.id}`, node); }
  };
  elements.set("#entry-form", form);
  const state = { ...newState(), photo: originalPhoto, savedFoodsApi: null, skipSavedFoodMatch: false };
  let inserted;
  let ledgerWrites = 0;
  const duplicateFilters = [];
  let releasePreflight;
  const preflightGate = new Promise(resolve => { releasePreflight = resolve; });
  const confirmations = [];
  const failures = [];
  const renders = { ledger: 0, totals: 0 };
  const scope = runtime(["setQuickLogBusy", "preflightQuickLogEstimate", "showQuickLogAnalysisBlocker", "removeSavedDraft", "refreshLedgerAfterSave", "hasUsableSavedEstimate", "reconcileSavedEstimate"], {
    state, user: { id: owner }, quickRequestId: "retained-request-id", quickLogSubmitting: false, restaurantQuickContext: null,
    $: selector => elements.get(selector) || null,
    document: { createElement: () => ({ setAttribute() {} }) },
    selectedQuickEntryDate: () => "2026-12-01", occurredAtForEntryDate: () => "2026-12-01T12:00:00Z",
    entryDateDisplayLabel: () => "today", hydrationOunces: () => 16,
    hydrationNeedsNutritionEstimate: description => !description.includes("plain water"),
    async prepareMemberAiConnection() {
      counters.preflight += 1;
      if (overlap) await preflightGate;
      if (!hasConnection) throw Object.assign(new Error("Choose your beta AI connection first."), { status: 422, code: "AI_CONNECTION_REQUIRED" });
      return { storage: "beta_sponsor", provider: "anthropic" };
    },
    saveQuickDraft() { counters.draftSave += 1; },
    hideSavedFoodMatchPrompt() {}, mealPhotoValidationMessage: () => "",
    toast() {}, renderLedger() { renders.ledger += 1; }, renderTotals() { renders.totals += 1; }, renderPendingPhotos() {}, resetQuickEntryDate() {}, loadLedger: async () => { if (ledgerFailure) throw new Error("Ledger refresh unavailable"); },
    mealLabels: new Set(["Lunch"]), defaultMealLabel: () => "Lunch", crypto: { randomUUID: () => "next-request-id" },
    mealDrafts: { async remove() { counters.draftRemove += 1; if (draftFailure) throw new Error("Local draft cleanup unavailable"); } },
    async uploadMealPhotos() { counters.upload += 1; return ["synthetic-photo-path"]; },
    supabase: {
      storage: { from: () => ({ remove: async () => ({ error: null }) }) },
      from() {
        return {
          insert(payload) { counters.insert += 1; inserted = payload; if (!duplicate) ledgerWrites += 1; return { select: () => ({ single: async () => duplicate ? { data: null, error: { code: "23505" } } : { data: { id: "new-entry" }, error: null } }) }; },
          select() { const query = { eq(key, value) { duplicateFilters.push([key, value]); return query; }, async maybeSingle() { return { data: { id: "new-entry", description: input.value.trim(), kind, nutrition_estimate: { ...nutrients } }, error: null }; } }; return query; }
        };
      }
    },
    async invokeMealEstimate() { counters.provider += 1; return { data: { ok: true, estimate: { ...nutrients } }, error: null }; },
    async verifySavedEstimate() { if (!persisted) throw new Error("Saved estimate is still pending"); return { id: "new-entry", status: "estimated", nutrition_estimate: { ...nutrients } }; },
    reportSavedEstimate: confirmation => confirmations.push(confirmation),
    handleEstimateFailure: async error => { failures.push(error.message); return error.message; }
  });
  const start = source.indexOf('$("#entry-form").addEventListener("submit", async (event) => {');
  const end = source.indexOf("\nasync function estimatePendingEntries()", start);
  assert.ok(start >= 0 && end > start);
  vm.runInContext(source.slice(start, end), scope);
  const event = { preventDefault() {}, submitter: { value: "" } };
  const first = listener(event);
  if (overlap) {
    assert.equal(scope.quickLogSubmitting, true);
    elements.get("#meal-label").value = "Dinner";
    scope.setQuickLogBusy(false);
    assert.equal(elements.get("#log-entry").disabled, true, "Category changes cannot reopen a pending submission");
    await listener(event);
    releasePreflight();
  }
  await first;
  assert.equal(scope.quickLogSubmitting, false);
  return { counters, inserted, input, form, state, scope, elements, originalPhoto, confirmations, failures, ledgerWrites, duplicateFilters, renders };
}
let result = await quickLog();
assert.deepEqual(result.counters, { insert: 0, upload: 0, provider: 0, draftSave: 1, draftRemove: 0, preflight: 1 });
assert.equal(result.input.value, "Synthetic meal description");
assert.equal(result.form.mealPhotoFiles[0], result.originalPhoto);
assert.equal(result.state.photo, result.originalPhoto);
assert.equal(result.scope.quickRequestId, "retained-request-id");
assert.match(result.elements.get("#quick-entry-analysis-status").textContent, /text and photos are still here/);

result = await quickLog({ kind: "hydration", photo: false });
assert.equal(result.counters.preflight, 0, "Plain water must not require an AI provider");
assert.equal(result.counters.provider, 0);
assert.equal(result.counters.insert, 1);
assert.equal(result.inserted.status, "estimated");
assert.equal(result.counters.draftRemove, 1);

for (const failure of [{ draftFailure: true }, { ledgerFailure: true }, { draftFailure: true, ledgerFailure: true }]) {
  result = await quickLog({ hasConnection: true, photo: false, ...failure });
  assert.equal(result.counters.insert, 1);
  assert.equal(result.counters.provider, 1, "Post-save cleanup and refresh errors cannot prevent the estimate request");
  assert.equal(result.confirmations[0].savedEntry.status, "estimated");
  assert.equal(result.failures.length, 0);
  assert.equal(result.renders.totals, 1, "Verified Quick Log completion renders totals even when refresh fails");
}
result = await quickLog({ hasConnection: true, photo: false, persisted: false });
assert.equal(result.counters.provider, 1);
assert.equal(result.confirmations[0].savedEntry, undefined, "HTTP success cannot confirm a pending saved row");
assert.match(result.confirmations[0].message, /still pending/);
result = await quickLog({ hasConnection: true, photo: false, duplicate: true });
assert.equal(result.ledgerWrites, 0, "A restored already-saved request cannot create another ledger row");
assert.equal(result.confirmations[0].savedEntry.id, "new-entry");
assert.ok(result.duplicateFilters.some(([key, value]) => key === "user_id" && value === owner));
assert.ok(result.duplicateFilters.some(([key, value]) => key === "client_request_id" && value === "retained-request-id"));

result = await quickLog({ hasConnection: true, overlap: true });
assert.equal(result.counters.preflight, 1);
assert.equal(result.counters.insert, 1);
assert.equal(result.counters.upload, 1);
assert.equal(result.counters.provider, 1);
assert.equal(result.counters.draftRemove, 1);

// Read-back confirmation must reject HTTP-success-without-save and partial nutrition.
const filters = [];
let saved = { id: oldEntry.id, status: "pending_estimate", nutrition_estimate: { ...nutrients } };
const verifier = runtime(["hasUsableSavedEstimate", "verifySavedEstimate"], {
  user: { id: owner },
  supabase: { from(table) {
    assert.equal(table, "ledger_entries");
    const query = { select() { return query; }, eq(key, value) { filters.push([key, value]); return query; }, async maybeSingle() { return { data: saved, error: null }; } };
    return query;
  } }
});
await assert.rejects(verifier.verifySavedEstimate(oldEntry.id), /saved result has not been completed/);
saved = { ...saved, status: "estimated", nutrition_estimate: { calories: 210 } };
await assert.rejects(verifier.verifySavedEstimate(oldEntry.id), /saved result has not been completed/);
saved.nutrition_estimate = { ...nutrients };
assert.equal((await verifier.verifySavedEstimate(oldEntry.id)).id, oldEntry.id);
assert.ok(filters.some(([key, value]) => key === "user_id" && value === owner), "Verification stays account-scoped");

// Execute retry behavior against a mock backend that can return 200 without saving.
async function retry({ persisted = false, errorAfterWrite = false, ledgerFailure = false, staleLocalEntry = false } = {}) {
  const state = { ...newState(), recentEntries: [{ ...oldEntry }], pendingEntries: [{ ...oldEntry }], pendingEstimateCount: 1 };
  const messages = [], failures = [];
  const renders = { ledger: 0, totals: 0 };
  let invocations = 0;
  const scope = runtime(["hasUsableSavedEstimate", "verifySavedEstimate", "reconcileSavedEstimate", "refreshLedgerAfterSave", "retryEstimateEntry"], {
    state, user: { id: owner }, $: () => ({ hidden: false }), renderLedger() { renders.ledger += 1; }, renderTotals() { renders.totals += 1; },
    entryById: id => staleLocalEntry ? { ...oldEntry, status: "estimated" } : state.pendingEntries.find(entry => entry.id === id),
    prepareMemberAiConnection: async () => ({ storage: "beta_sponsor", provider: "anthropic" }),
    async invokeMealEstimate() {
      invocations += 1;
      return { data: { ok: true, estimate: { ...nutrients } }, error: errorAfterWrite ? new Error("Browser wait timed out") : null };
    },
    supabase: { from() { const query = { select() { return query; }, eq() { return query; }, async maybeSingle() { return { data: { ...oldEntry, status: persisted ? "estimated" : "pending_estimate", nutrition_estimate: persisted ? { ...nutrients } : {} }, error: null }; } }; return query; } },
    loadLedger: async () => { if (ledgerFailure) throw new Error("Ledger refresh unavailable"); }, toast: message => messages.push(message),
    handleEstimateFailure: async error => failures.push(error.message)
  });
  const completed = await scope.retryEstimateEntry(oldEntry.id, { announceStart: false, ...(staleLocalEntry ? { savedEntry: oldEntry } : {}) });
  return { completed, invocations, messages, failures, state, renders };
}
result = await retry();
assert.equal(result.completed, false);
assert.equal(result.invocations, 1);
assert.equal(result.messages.length, 0, "No success announcement before persisted completion");
assert.match(result.failures[0], /saved result has not been completed/);
assert.equal(result.state.estimatingEntryIds.size, 0);
result = await retry({ persisted: true, errorAfterWrite: true });
assert.equal(result.completed, true, "A saved result survives a later transport/accounting error");
assert.equal(result.invocations, 1);
assert.match(result.messages[0], /logged date/);
assert.doesNotMatch(result.messages[0], /today/);
result = await retry({ persisted: true, ledgerFailure: true, staleLocalEntry: true });
assert.equal(result.completed, true, "A committed edit can estimate despite its stale local row and failed refresh");
assert.equal(result.invocations, 1);
assert.equal(result.failures.length, 0);
assert.equal(result.state.pendingEntries.length, 0, "Verified completion removes stale Retry rows even when refresh fails");
assert.equal(result.state.pendingEstimateCount, 0);
assert.equal(result.state.recentEntries[0].status, "estimated");
assert.equal(result.state.recentEntries[0].description, oldEntry.description);
assert.equal(result.state.recentEntries[0].occurred_at, oldEntry.occurred_at);
assert.equal(result.renders.totals, 1, "Verified retry completion renders totals even when refresh fails");

const cacheState = { ...newState(), entries: [{ ...oldEntry }], recentEntries: [{ ...oldEntry }], pendingEntries: [{ ...oldEntry }], pendingEstimateCount: 4 };
cacheState.estimateFailures.set(oldEntry.id, "Prior failure");
const cache = runtime(["hasUsableSavedEstimate", "reconcileSavedEstimate"], { state: cacheState, renderLedger() {}, renderTotals() {} });
const verifiedRow = { id: oldEntry.id, status: "estimated", nutrition_estimate: { ...nutrients } };
cache.reconcileSavedEstimate(verifiedRow);
cache.reconcileSavedEstimate(verifiedRow);
assert.equal(cacheState.pendingEstimateCount, 3, "Repeated readback cannot decrement the pending count twice");
assert.equal(cacheState.entries[0].status, "estimated");
assert.equal(cacheState.estimateFailures.has(oldEntry.id), false);
cache.reconcileSavedEstimate({ ...verifiedRow, id: "not-loaded" });
assert.equal(cacheState.entries.length, 1, "Readback does not invent rows or dates outside the loaded ledger");

// A separate account-scoped pending query reaches old dates and paginates.
const history = Array.from({ length: 53 }, (_, index) => ({ ...oldEntry, id: `old-${index}` }));
const recent = [{ ...oldEntry, id: "today", occurred_at: new Date().toISOString() }];
const queries = [];
let pendingQueryError = null;
const historyState = newState();
const loader = runtime(["loadPendingEstimatePage", "loadLedger"], {
  state: historyState, pendingEstimatePageSize: 50, user: { id: owner }, localEntryDateValue: localDateValue,
  renderLedger() {}, renderTotals() {}, metricBreakdownCurrentMetric: null,
  supabase: { from(table) {
    const details = { table, filters: [], range: null, dates: [] }; queries.push(details);
    const q = {
      select() { return q; }, eq(key, value) { details.filters.push([key, value]); return q; },
      gte(key, value) { details.dates.push([key, value]); return q; }, order() { return q; },
      range(start, end) { details.range = [start, end]; return q; },
      then(resolve, reject) {
        const pending = details.filters.some(([key, value]) => key === "status" && value === "pending_estimate");
        if (pending && pendingQueryError) return Promise.resolve({ data: null, count: null, status: pendingQueryError.status, error: pendingQueryError }).then(resolve, reject);
        if (pending && details.range[0] > 0 && details.range[0] >= history.length) {
          return Promise.resolve({ data: null, count: null, status: 416, error: { code: "PGRST103", message: "Requested range is not satisfiable" } }).then(resolve, reject);
        }
        return Promise.resolve(pending
          ? { data: history.slice(details.range[0], details.range[1] + 1), count: history.length, error: null }
          : { data: recent, error: null }).then(resolve, reject);
      }
    };
    return q;
  } }
});
await loader.loadLedger();
assert.equal(historyState.pendingEntries.length, 50);
assert.equal(historyState.pendingEntries[0].occurred_at, oldDate);
assert.equal(historyState.pendingEstimateCount, 53);
assert.equal(historyState.entries.length, 1, "Historical pending entries must not enter today's totals");
assert.ok(queries.every(query => query.filters.some(([key, value]) => key === "user_id" && value === owner)));
const pendingQuery = queries.find(query => query.range);
assert.deepEqual(pendingQuery.range, [0, 49]);
assert.equal(pendingQuery.dates.length, 0, "Pending recovery must not have the seven-day cutoff");
historyState.pendingEstimateOffset = 50;
await loader.loadLedger();
assert.equal(historyState.pendingEntries.length, 3);
assert.equal(historyState.pendingEntries[0].id, "old-50");

history.length = 51;
await loader.loadLedger();
assert.equal(historyState.pendingEntries.length, 1);
history.pop(); // Completing the last entry on page two leaves exactly 50 rows.
await loader.loadLedger();
assert.equal(historyState.pendingEstimateOffset, 0);
assert.equal(historyState.pendingEntries.length, 50);
assert.equal(historyState.pendingEntries[0].id, "old-0");
assert.equal(historyState.pendingEstimateCount, 50);
pendingQueryError = { code: "42501", message: "Permission denied", status: 403 };
historyState.pendingEstimateOffset = 50;
await assert.rejects(loader.loadPendingEstimatePage(), error => error.code === "42501");
assert.equal(historyState.pendingEstimateOffset, 50, "Do not hide unrelated query errors by resetting the page");
pendingQueryError = { code: "PGRST103", message: "Requested range is not satisfiable", status: 416 };
historyState.pendingEstimateOffset = 0;
const beforeInvalidFirstPage = queries.length;
await assert.rejects(loader.loadPendingEstimatePage(), error => error.code === "PGRST103");
assert.equal(queries.length, beforeInvalidFirstPage + 1, "A failed first-page request must not loop");

// One unrelated already-estimated row and one failed row cannot block valid work.
// A deliberate batch click dispatches at most three, regardless of queue length.
const batchState = {
  ...newState(),
  pendingEntries: [{ ...oldEntry, id: "already-done", kind: "hydration", status: "estimated" },
    ...Array.from({ length: 5 }, (_, index) => ({ ...oldEntry, id: `retry-${index}` }))]
};
const attempted = [], batchMessages = [];
const batch = runtime(["estimatePendingEntries"], {
  state: batchState, pendingEstimateBatchSize: 3,
  hasCurrentCoreMembership: () => true, prepareMemberAiConnection: async () => ({}), renderLedger() {},
  async retryEstimateEntry(id) { attempted.push(id); return id !== "retry-0"; },
  loadLedger: async () => {}, toast: message => batchMessages.push(message)
});
await batch.estimatePendingEntries();
assert.deepEqual(attempted, ["retry-0", "retry-1", "retry-2"]);
assert.match(batchMessages.at(-1), /^2 of 3 estimates completed/);
assert.equal(batchState.pendingRecoveryBusy, false);

// The busy guard applies before asynchronous connection lookup, so a rapid
// second click cannot begin an overlapping recovery batch.
let releaseConnection;
const connectionReady = new Promise(resolve => { releaseConnection = resolve; });
const concurrentAttempts = [];
const concurrentState = { ...newState(), pendingEntries: batchState.pendingEntries };
const concurrent = runtime(["estimatePendingEntries"], {
  state: concurrentState, pendingEstimateBatchSize: 3, hasCurrentCoreMembership: () => true,
  prepareMemberAiConnection: () => connectionReady, renderLedger() {}, loadLedger: async () => {}, toast() {},
  async retryEstimateEntry(id) { concurrentAttempts.push(id); return true; }
});
const firstBatch = concurrent.estimatePendingEntries();
await concurrent.estimatePendingEntries();
assert.equal(concurrentAttempts.length, 0);
assert.equal(concurrentState.pendingRecoveryBusy, true);
releaseConnection({});
await firstBatch;
assert.deepEqual(concurrentAttempts, ["retry-0", "retry-1", "retry-2"]);
assert.equal(concurrentState.pendingRecoveryBusy, false);

// Changing provider selection updates recovery UI only; it cannot initiate paid work.
let onConnectionChange;
let automaticProviderCalls = 0;
const connectionState = { ...newState(), pendingEstimateCount: 2 };
const connectionScope = { state: connectionState, $: () => null, renderLedger() {}, toast() {},
  window: { addEventListener(name, callback) { assert.equal(name, "mealdaddy:beta-connection-changed"); onConnectionChange = callback; } },
  estimatePendingEntries() { automaticProviderCalls += 1; }, invokeMealEstimate() { automaticProviderCalls += 1; }
};
vm.createContext(connectionScope);
const eventStart = source.indexOf('window.addEventListener("mealdaddy:beta-connection-changed"');
const eventEnd = source.indexOf("\n});", eventStart) + 4;
vm.runInContext(source.slice(eventStart, eventEnd), connectionScope);
onConnectionChange();
assert.equal(automaticProviderCalls, 0);
const startup = source.slice(source.lastIndexOf("\ntry {\n  await restoreQuickDraft();"));
assert.doesNotMatch(startup, /estimatePendingEntries\s*\(/, "Page load must not start historical recovery");

const coachingState = { ...newState(), entries: [{ ...oldEntry }] };
const coachingElements = new Map(["#coach-feedback-title", "#coach-feedback-support", "#coach-feedback-suggestion", "#personalize-feedback"].map(id => [id, {}]));
const coaching = runtime(["renderCoachFeedback"], { state: coachingState, $: id => coachingElements.get(id) });
coaching.renderCoachFeedback({});
assert.match(coachingElements.get("#coach-feedback-support").textContent, /still needs a nutrition estimate/);
assert.match(coachingElements.get("#coach-feedback-suggestion").textContent, /View unfinished entries/);
coachingState.estimatingEntryIds.add(oldEntry.id);
coaching.renderCoachFeedback({});
assert.match(coachingElements.get("#coach-feedback-support").textContent, /estimate is running/);

console.log("Pending-estimate recovery runtime checks passed.");
