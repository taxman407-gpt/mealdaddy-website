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
const assets = { async fetch(request) {
  const pathname = new URL(request.url).pathname;
  if (pathname === "/app/supabase-client.js") return new Response("export const supabase = {auth:{onAuthStateChange(){}, async getSession(){return {data:{session:null}}}}};", { headers: { "Content-Type": types[".js"] } });
  if (pathname === "/app/register-sw.js") return new Response("", { headers: { "Content-Type": types[".js"] } });
  const file = pathname === "/" ? "/index.html" : pathname;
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
let sequence = 0;
let buffer = "";
chrome.stdio[4].setEncoding("utf8").on("data", data => {
  buffer += data;
  let end;
  while ((end = buffer.indexOf("\0")) >= 0) {
    const message = JSON.parse(buffer.slice(0,end));
    buffer = buffer.slice(end + 1);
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
const stopped = Promise.withResolvers();
chrome.once("error", stopped.reject);
chrome.once("exit", () => stopped.reject(Error("Chrome exited during verification.")));
const timeout = setTimeout(() => stopped.reject(Error("Browser verification timed out.")),60000);
try {
  await Promise.race([(async()=>{await checkWidth(390);await checkWidth(1280)})(), stopped.promise]);
} finally {
  clearTimeout(timeout);
  chrome.kill();
  server.closeAllConnections();server.close();
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
