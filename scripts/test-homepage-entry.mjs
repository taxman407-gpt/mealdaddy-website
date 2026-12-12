import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, extname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import worker from "../worker.js";

const root = new URL("../", import.meta.url);
const types = { ".html":"text/html", ".gif":"image/gif", ".png":"image/png", ".js":"text/javascript", ".css":"text/css", ".webmanifest":"application/manifest+json" };
let testMealDraft = false;
const assets = { async fetch(request) {
  const pathname = new URL(request.url).pathname;
  if (testMealDraft && pathname === "/app/supabase-client.js") {
    return new Response(await readFile(new URL("tests/browser/meal-draft-client.js",root)), {headers:{"Content-Type":types[".js"]}});
  }
  if (pathname === "/app/founding-availability.js") return new Response("", {headers:{"Content-Type":types[".js"]}});
  if (pathname === "/app/supabase-client.js") return new Response("export const supabase = {auth:{onAuthStateChange(){}, async getSession(){return {data:{session:null}}}}};", { headers: { "Content-Type": types[".js"] } });
  // Only the signed-in dashboard controller is stubbed. Launch handling and its service worker run normally.
  if (!testMealDraft && pathname === "/app/app.js") return new Response("", { headers: { "Content-Type": types[".js"] } });
  const file = pathname.endsWith("/") ? pathname + "index.html" : pathname;
  if (!(file === "/index.html" || file.startsWith("/assets/homepage/") || file.startsWith("/app/"))) return new Response(null, { status:404 });
  try { return new Response(await readFile(new URL("." + file, root)), { headers: { "Content-Type": types[extname(file)] || "application/octet-stream" } }); }
  catch { return new Response(null, { status:404 }); }
} };
const server = createServer(async (req, res) => {
  const response = await worker.fetch(new Request("http://127.0.0.1:" + server.address().port + req.url), { ASSETS: assets });
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
});
await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
const origin = "http://127.0.0.1:" + server.address().port;
const profile = await mkdtemp(join(tmpdir(), "mealdaddy-entry-"));
const flags = ["--headless", "--disable-gpu", "--no-first-run", "--disable-background-networking", "--disable-dev-shm-usage", "--remote-debugging-pipe", "--user-data-dir=" + profile];
if (process.env.CHROME_NO_SANDBOX === "1") flags.push("--no-sandbox");
const chrome = spawn(process.env.CHROME_BIN || "google-chrome", flags, { stdio:["ignore","ignore","ignore","pipe","pipe"] });
const pending = new Map();
const childPages = new Map();
let sequence = 0;
let buffer = "";
chrome.stdio[4].setEncoding("utf8").on("data", data => {
  buffer += data;
  let end;
  while ((end = buffer.indexOf("\0")) >= 0) {
    const message = JSON.parse(buffer.slice(0,end));
    buffer = buffer.slice(end + 1);
    if (message.method === "Target.attachedToTarget" && message.params.targetInfo.type === "page") {
      childPages.set(message.sessionId, message.params.sessionId);
    }
    const reply = pending.get(message.id);
    if (reply) {
      pending.delete(message.id);
      message.error ? reply.reject(Error(message.error.message)) : reply.resolve(message.result);
    }
  }
});
function send(method, params = {}, sessionId) {
  const id = ++sequence;
  const reply = Promise.withResolvers();
  pending.set(id, reply);
  chrome.stdio[3].write(JSON.stringify({id,method,params,sessionId}) + "\0");
  return reply.promise;
}
async function checkWidth(width) {
  const {targetId} = await send("Target.createTarget",{url:"about:blank"});
  const {sessionId} = await send("Target.attachToTarget",{targetId,flatten:true});
  const call = (method,params) => send(method,params,sessionId);
  const evaluate = async expression => {
    const value = await call("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
    if (value.exceptionDetails) throw Error(value.exceptionDetails.exception?.description || value.exceptionDetails.text);
    return value.result.value;
  };
  async function waitFor(expression) {
    for (let i=0;i<120;i++) { if (await evaluate(expression)) return; await delay(100); }
    throw Error("Timed out waiting for " + expression);
  }
  const bounds = selector => evaluate("JSON.stringify(document.querySelector(" + JSON.stringify(selector) + ").getBoundingClientRect().toJSON())");
  await call("Emulation.setDeviceMetricsOverride",{width,height:844,deviceScaleFactor:1,mobile:width < 700});
  await call("Page.enable");
  await call("Page.navigate",{url:origin+"/"});
  await waitFor("document.readyState === 'complete' && Boolean(document.querySelector('.hero-logo')?.naturalWidth)");
  assert.equal(await evaluate("innerWidth"),width);
  assert.equal(await evaluate("document.querySelectorAll('.app-capture img').length"),3);
  assert.equal(await evaluate("[...document.querySelectorAll('.app-capture img')].every(i=>i.naturalWidth>0)"),true);
  const frames = await evaluate("(async()=>{const url=document.querySelector('.hero-logo').currentSrc;const decoder=new ImageDecoder({data:await (await fetch(url)).arrayBuffer(),type:'image/gif'});await decoder.tracks.ready;return decoder.tracks.selectedTrack.frameCount})()");
  assert.ok(frames > 1, "The displayed chef must be the animated GIF.");
  const position = JSON.parse(await bounds("#open-account"));
  await evaluate("scrollTo({top:700,behavior:'instant'})");
  await waitFor("!document.querySelector('.back-to-top').hidden");
  assert.deepEqual(JSON.parse(await bounds("#open-account")), position);
  await evaluate("document.querySelector('#open-account').click()");
  await waitFor("location.pathname==='/app/auth.html' && document.readyState==='complete' && !!document.querySelector('#phone-install-guide')");
  await waitFor("Boolean(navigator.serviceWorker.controller) && document.readyState === 'complete' && !!document.querySelector('#auth-submit')");
  const signin = JSON.parse(await bounds("#auth-submit"));
  assert.ok(Math.abs(signin.x-position.x)<=1 && Math.abs(signin.y-position.y)<=1 && signin.width===position.width && signin.height===position.height, "Sign in should occupy the Open MealDaddy touch target at " + width + "px: " + JSON.stringify({position,signin}));
  assert.equal(await evaluate("document.querySelector('#phone-install-guide').open"),false);
  await evaluate("document.querySelector('#signup-tab').click()");
  assert.equal(await evaluate("document.querySelector('#phone-install-guide').open"),true);
  await evaluate("document.querySelector('#signin-tab').click()");
  assert.equal(await evaluate("document.querySelector('#phone-install-guide').open"),false);
  await evaluate("document.querySelector('#phone-install-guide summary').click()");
  assert.equal(await evaluate("document.querySelector('#phone-install-guide').open"),true);
  await send("Target.closeTarget",{targetId});
  console.log(width + "px verified. Chef animation frames: " + frames + ". Account destination, button alignment, screenshots, scroll controls and phone instructions passed.");
}
async function checkRelaunch() {
  const pageSession = sessionId => {
    const call = (method, params={}) => send(method,params,sessionId);
    const evalPage = async expression => {
      const result = await call("Runtime.evaluate",{expression, awaitPromise:true, returnByValue:true});
      if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    async function wait(expression) {
      for (let n=0;n<100;n++) {
        if (await evalPage(expression)) return;
        await delay(100);
      }
      throw Error("Relaunch check timed out at " + await evalPage("location.href") + ": " + expression);
    }
    return {call,evalPage,wait};
  };
  async function tab(targetId) {
    const {targetInfo} = await send("Target.getTargetInfo",{targetId});
    const {sessionId} = await send("Target.attachToTarget",{targetId,flatten:true});
    if (targetInfo.type === "page") return pageSession(sessionId);
    assert.equal(targetInfo.type,"tab");
    await send("Target.setAutoAttach",{
      autoAttach:true,waitForDebuggerOnStart:false,flatten:true,filter:[{type:"page"}]
    },sessionId);
    for (let i = 0; i < 100; i++) {
      if (childPages.has(sessionId)) return pageSession(childPages.get(sessionId));
      await delay(50);
    }
    throw Error("Chrome did not attach the installed tab's page.");
  }
  const makeTab = async () => (await send("Target.createTarget",{url:"about:blank"})).targetId;
  const dashboardId = await makeTab();
  const app = await tab(dashboardId);
  await app.call("Page.navigate",{url:origin+"/app/app.html"});
  await app.wait("Boolean(document.querySelector('#coach-action-context') && navigator.serviceWorker.controller)");
  await app.evalPage("document.querySelector('#coach-action-context').value = 'unfinished meal'");
  const homeId = await makeTab();
  const home = await tab(homeId);
  await home.call("Page.navigate",{url:origin+"/"});
  await home.wait("document.readyState==='complete' && Boolean(document.querySelector('#open-account'))");
  await send("Target.activateTarget",{targetId:homeId});
  await home.wait("document.hasFocus()");
  const point = await home.evalPage("(()=>{const b=document.querySelector('#open-account').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()");
  for (const type of ["mousePressed","mouseReleased"]) {
    await home.call("Input.dispatchMouseEvent",{type,button:"left",clickCount:1,...point});
  }
  await home.wait("document.visibilityState === 'hidden' || document.querySelector('#app-already-open')?.open || location.pathname === '/app/auth.html'");
  assert.equal(await home.evalPage("location.pathname"),"/","An existing app must not silently open a second account screen.");
  assert.equal(await app.evalPage("document.querySelector('#coach-action-context').value"), "unfinished meal");
  if (await home.evalPage("document.querySelector('#app-already-open').open")) {
    assert.equal(await home.evalPage("document.querySelector('#app-already-open a').getAttribute('href')"),"/app/auth.html");
    await home.evalPage("document.querySelector('#app-already-open button').click()");
    console.log("Browser reserved tab switching. The homepage detected the existing tab and kept its draft intact.");
  } else {
    assert.equal(await app.evalPage("document.hasFocus()"),true);
    console.log("Homepage focused the existing browser tab with its draft intact.");
  }
  await send("Target.closeTarget",{targetId:homeId});
  await send("Target.closeTarget",{targetId:dashboardId});
  const manifestId = origin+"/app/";
  await send("PWA.install",{manifestId,installUrlOrBundleUrl:origin+"/app/app.html"});
  const first = await send("PWA.launch",{manifestId});
  const installed = await tab(first.targetId);
  await installed.wait("document.readyState==='complete' && Boolean(document.querySelector('#coach-action-context'))");
  await installed.evalPage("document.querySelector('#coach-action-context').value='installed app draft'");
  const second = await send("PWA.launch",{manifestId});
  assert.equal(second.targetId,first.targetId,"The installed icon should reuse its app window.");
  assert.equal(await installed.evalPage("document.querySelector('#coach-action-context').value"),"installed app draft");
  await send("PWA.launch",{manifestId,url:origin+"/app/auth.html?mode=recovery"});
  await installed.wait("location.pathname === '/app/auth.html' && new URLSearchParams(location.search).get('mode') === 'recovery'");
  await send("PWA.uninstall",{manifestId});
  console.log("Repeated installed app launch preserved the draft. Explicit recovery launch reached account recovery.");
  testMealDraft = true;
  const mealTab = await makeTab();
  try {
    const page = await tab(mealTab);
    await page.call("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await page.call("Page.navigate",{url:origin+"/app/app.html?view=plan"});
    await page.wait("document.querySelector('#greeting')?.textContent.includes('Photo Tester')");
    const exercise = await readFile(new URL("tests/browser/restaurant-photo-flow.js",root),"utf8");
    await page.evalPage(exercise);
    await page.call("Page.reload");
    await page.wait("document.querySelector('#entry-form')?.mealPhotoFiles?.length === 2");
    await page.evalPage("document.querySelector('#log-entry').click()");
    await page.wait("window.mealFixture?.rows.length === 1 && document.querySelector('#quick-entry').value === ''");
    const {rows, uploads} = await page.evalPage("window.mealFixture");
    assert.equal(rows.length,1);
    assert.equal(uploads.length,2);
    assert.deepEqual(rows[0].nutrition_estimate.photo_paths,uploads);
    assert.equal(rows[0].nutrition_estimate.restaurant,"Taco Bell");
    assert.deepEqual(rows[0].nutrition_estimate.substitutions,["No rice"]);
    assert.match(rows[0].description,/my lunch notes/);
    assert.equal(rows[0].meal_label,"Lunch");
    assert.equal(rows[0].client_request_id,await page.evalPage("sessionStorage.expectedMealRequest"));
    assert.equal(await page.evalPage("new Date(window.mealFixture.rows[0].occurred_at).toLocaleDateString('en-CA')"),await page.evalPage("sessionStorage.expectedMealDate"));
    console.log("390px restaurant photo flow passed. Cancel preserved the draft. Two photos, the order and substitutions survived reload and logged as one meal.");
  } finally {
    testMealDraft = false;
    await send("Target.closeTarget",{targetId:mealTab});
  }
}
const stopped = Promise.withResolvers();
chrome.once("error", stopped.reject);
chrome.once("exit", () => stopped.reject(Error("Chrome exited during verification.")));
const timeout = setTimeout(() => stopped.reject(Error("Browser verification timed out.")),90000);
try {
  await Promise.race([(async()=>{await checkWidth(390);await checkWidth(1280);await checkRelaunch()})(), stopped.promise]);
} finally {
  clearTimeout(timeout);
  chrome.kill();
  server.closeAllConnections();server.close();
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
